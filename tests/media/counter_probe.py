"""Darwin-only disposable counter experiment. No media parser, port arguments or routes."""
from collections import deque
import ctypes
import json
import os
from select import select
import signal
import socket
import struct
import subprocess
import sys
import time

MS = 1_000_000
LO = "127.0.0.1"
# Darwin SDK sys/socket.h. Require an actual kernel cmsg on every echo.
SO_TIMESTAMP_MONOTONIC, SCM_TIMESTAMP_MONOTONIC = 0x0800, 4
lib = ctypes.CDLL(None)
lib.mach_absolute_time.restype = lib.mach_continuous_time.restype = ctypes.c_uint64
ratio = (ctypes.c_uint32 * 2)()


def require(ok):
    if not ok:
        raise RuntimeError("counter evidence incomplete")


require(sys.platform == "darwin" and lib.mach_timebase_info(ctypes.byref(ratio)) == 0)


def ns(ticks):
    return ticks * ratio[0] // ratio[1]


def now():
    return ns(lib.mach_continuous_time())


def mapping():
    a = now()
    stamp = ns(lib.mach_absolute_time())
    b = now()
    require(0 <= b - a <= MS)
    return a - stamp, b - stamp


def gate(s):
    # One inherited connected socket, one immutable generation, one grant.
    require(s.getpeername()[0] == s.getsockname()[0] == LO)
    s.setblocking(False)
    print("ready", flush=True)
    require(select([0], [], [], 3)[0])
    start, end = struct.unpack("!QQ", os.read(0, 16))
    last = now()
    wall = time.time_ns() - last
    require(start <= last < start + 250 * MS and last < end <= start + 10000 * MS)
    offset, _ = mapping()
    queue = deque()
    sent = dropped = peak = repeats = 0
    stopped = False

    def allowed():
        nonlocal last, stopped, dropped
        at = now()
        # A 50 ms experimental early stop. There is no proven OS tail bound.
        if (at < last or at + 50 * MS >= end or
                abs(time.time_ns() - at - wall) > MS or abs(mapping()[0] - offset) > MS):
            stopped = True
        last = at
        if stopped:
            dropped += len(queue)
            queue.clear()
        return not stopped

    while now() < start + 17_000 * MS:
        allowed()
        delay = min(.02, max(0, (queue[0][0] - last) / 1e9)) if queue else .02
        ready = select([0, s], [], [], delay)[0]
        if 0 in ready:
            cmd = os.read(0, 1)
            if cmd == b"X":
                stopped = True
            elif cmd == b"R":
                repeats += 1  # Duplicate of the sole validation, never re-anchor.
            else:
                require(cmd == b"Q")
                break
        if s in ready:
            data = s.recv(5)
            seq, = struct.unpack("!I", data)
            if allowed() and len(queue) < 8:
                queue.append((last + 25 * MS, data, seq % 5 == 1))
                peak = max(peak, len(queue))
        while queue and allowed() and queue[0][0] <= last:
            due, data, repair = queue.popleft()
            # Every fifth counter also exercises a delayed synthetic repair copy.
            if last - due > 55 * MS or not allowed():
                dropped += 1
                continue
            require(s.send(data) == 4)
            sent += 1
            if repair and allowed() and len(queue) < 8:
                queue.append((last + 10 * MS, struct.pack("!I", seq | 0x80000000), False))
                peak = max(peak, len(queue))
    require(stopped and not queue)
    print(json.dumps(dict(sent=sent, purged=dropped, peak=peak, repeats=repeats)))


def control(word):
    print(word, flush=True)
    require(select([0], [], [], 2)[0])
    return int(sys.stdin.readline())


def observe(rx, proc, mode):
    require(select([proc.stdout], [], [], 2)[0] and proc.stdout.readline() == b"ready\n")
    lo, hi = mapping()
    start = now()
    lifetime = control("validate")
    # Start before the DB read. Deduct full elapsed time, 1 ms SQL rounding,
    # 1 ms mapping tolerance and 1 ms local drift allowance. Abort on ambiguity.
    rtt = now() - start
    require(rtt + 3 * MS <= 250 * MS and 0 < lifetime <= 10000)
    end = start + (lifetime - 3) * MS
    proc.stdin.write(struct.pack("!QQ", start, end))
    next_send = start
    begins, seen = {}, set()
    lower = upper = width = removal = replay = 0
    skew = 0
    calibration = hi - lo
    freeze_ms = []
    frozen = resumed = False
    # No authority traffic to the worker after bootstrap in the two fault cases.
    short = mode in {"session", "device"}
    duration = (4000 if short else 1600 if mode == "stop" else 15000) * MS
    while (elapsed := now() - start) < duration:
        if short and elapsed >= 3500 * MS and not replay:
            require(control("recheck") == 1)
            proc.stdin.write(b"R")
            replay = 1
        if not short and elapsed >= 100 * MS and not removal:
            require(control("remove") == 1)
            removal = now() - start
            if mode == "stop":
                proc.stdin.write(b"X")
        if mode == "freeze" and elapsed >= 2000 * MS and not frozen:
            proc.send_signal(signal.SIGSTOP)
            require(os.WIFSTOPPED(os.waitpid(proc.pid, os.WUNTRACED)[1]))
            freeze_ms.append((now() - start) / MS)
            frozen = True
        if mode == "freeze" and elapsed >= 12000 * MS and not resumed:
            proc.send_signal(signal.SIGCONT)
            freeze_ms.append((now() - start) / MS)
            resumed = True
        if mode != "stop" and elapsed >= 9000 * MS and not replay:
            proc.stdin.write(b"RR")
            replay = 2
        if mode != "stop" and elapsed >= 12000 * MS and replay == 2:
            require(control("recheck") == 1)
            proc.stdin.write(b"R")
            replay += 1
        if now() >= next_send and elapsed < duration - 200 * MS:
            seq = len(begins) + 1
            require(seq <= 800)
            begins[seq] = now()
            require(rx.send(struct.pack("!I", seq)) == 4)
            next_send = begins[seq] + 20 * MS
        if not select([rx], [], [], .005)[0]:
            continue
        packet, cmsgs, flags, _ = rx.recvmsg(4, 128)
        require(not flags & (socket.MSG_TRUNC | socket.MSG_CTRUNC))
        seq, = struct.unpack("!I", packet)
        stamp, = [ns(struct.unpack("=Q", v)[0]) for level, kind, v in cmsgs
                  if level == socket.SOL_SOCKET and kind == SCM_TIMESTAMP_MONOTONIC]
        a, b = mapping()
        skew = max(skew, abs(a - lo), abs(b - hi))
        calibration = max(calibration, b - a)
        require(skew <= MS)
        first = begins[seq & 0x7fffffff]
        # Independent emission bracket: original challenge <= send <= kernel receive.
        latest = stamp + max(b, hi) + MS
        require(seq not in seen and first <= stamp + max(b, hi) and latest < end)
        require(stamp + min(lo, a) <= now())
        seen.add(seq)
        width = max(width, latest - first)
        if latest > upper:
            lower, upper = first, latest
    proc.stdin.write(b"Q")
    require(proc.wait(timeout=1) == 0)
    result = json.loads(proc.stdout.readline())
    require(result["sent"] == len(seen) > 0 and result["repeats"] == replay)
    require((short and replay == 1) or (not short and removal))
    require(any(x >> 31 for x in seen))
    if mode == "freeze":
        require(resumed and start + 1500 * MS < upper < start + freeze_ms[0] * MS + MS)
        require(freeze_ms[0] < 2100 and freeze_ms[1] >= 12000)
    if mode == "partition" or short:
        require(upper > end - 250 * MS)
    if mode == "stop":
        require(upper < start + removal + 1000 * MS)
    result.update(mode=mode, offered=len(begins), repair=sum(x >> 31 for x in seen),
                  maxBracketNs=calibration, maxShiftNs=skew, freezeMs=freeze_ms,
                  validationMs=rtt/MS, removalAckMs=removal/MS,
                  deadlineMs=(end-start)/MS, lastMs=[(lower-start)/MS, (upper-start)/MS],
                  maxWidthMs=width/MS)
    print("result", json.dumps(result), flush=True)


def trial(mode):
    # Unwind the child supervisor even during an interrupted fault injection.
    def interrupt(signum, frame):
        raise SystemExit(128 + signum)

    signal.signal(signal.SIGTERM, interrupt)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as rx, \
         socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as tx:
        for s in (rx, tx):
            s.bind((LO, 0))
        rx.connect(tx.getsockname())
        tx.connect(rx.getsockname())
        rx.setsockopt(socket.SOL_SOCKET, SO_TIMESTAMP_MONOTONIC, 1)
        rx.setblocking(False)
        fd = tx.fileno()
        with subprocess.Popen([sys.executable, "-I", "-B", __file__, "gate", str(fd)],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              pass_fds=(fd,), bufsize=0) as proc:
            tx.close()
            try:
                observe(rx, proc, mode)
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=1)


if __name__ == "__main__":
    if sys.argv[1] == "gate":
        with socket.socket(fileno=int(sys.argv[2])) as endpoint:
            gate(endpoint)
    else:
        require(sys.argv[1] in {"stop", "partition", "freeze", "session", "device"})
        trial(sys.argv[1])
