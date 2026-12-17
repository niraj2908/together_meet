# Resource strategy

The [audit](../reports/STAGE_00_AUDIT.md) shows 8 GiB unified memory and about 21 GiB available disk. Docker reports about 3.82 GiB total VM memory. This is capacity, not measured consumption. Browser decode, GPU inference and the VM compete for the same physical memory.

- Start with native ARM tools, one browser engine and one test worker. Use one disposable database only when necessary. Avoid emulated images and simultaneous builds, large model loads and container suites.
- Before downloads estimate compressed and expanded size including browser binaries, images, build caches and weights. Proposed reserve is 15 GiB free. Defer work that could cross it. No automatic cleanup, drive access or Docker reconfiguration.
- Sample memory pressure, swap growth, disk and audio gaps before and during trials. Stop optional workloads on sustained pressure or degraded calls. Test a small quantized model alone before combining with media. Reduce frame sampling and disable effects before sacrificing audio.
- Run larger tests only on separately approved zero-cost resources. The laptop cannot validate distributed capacity by itself. Do not assume Python native wheels, GPU acceleration or ARM container support until tested.
