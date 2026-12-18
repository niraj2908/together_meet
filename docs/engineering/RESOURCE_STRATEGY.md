# Resource strategy

The [audit](../reports/STAGE_00_AUDIT.md) shows 8 GiB unified memory and about 21 GiB available disk. Docker reports about 3.82 GiB total VM memory. This is capacity, not measured consumption. Browser decode, GPU inference and the VM compete for the same physical memory.

- Start with native ARM tools, one browser engine and one test worker. Use one disposable database only when necessary. Avoid emulated images and simultaneous builds, large model loads and container suites.
- Before downloads estimate compressed and expanded size including browser binaries, images, build caches and weights. Proposed reserve is 15 GiB free. Defer work that could cross it. No automatic cleanup, drive access or Docker reconfiguration.
- Sample memory pressure, swap growth, disk and audio gaps before and during trials. Stop optional workloads on sustained pressure or degraded calls. Test a small quantized model alone before combining with media. Reduce frame sampling and disable effects before sacrificing audio.
- Run larger tests only on separately approved zero-cost resources. The laptop cannot validate distributed capacity by itself. Do not assume Python native wheels, GPU acceleration or ARM container support until tested.

## Stage 1 measurements

On the M1, the root dependency tree and workspace-local pnpm store each reported about 166 MiB. APFS clones can share blocks. Reserve space for tool archives, registry metadata, per-app caches and browser profiles too. Sample `df -k .` before and after installs and `du -sh node_modules .pnpm-store` for directory sizes. The [report](../reports/STAGE_01_FOUNDATION.md) separates wall time, sampled RSS and volume changes. Keep tests sequential and stop the development origin before rerunning resource measurements. No server VM or additional browser binary is required.

## Stage 2.1 database budget

Reserve 15 GiB on the laptop. Require more than 16 GiB before the two-job native build and at least 15.5 GiB before local startup. The [measured trial](../reports/STAGE_02_1_DATABASE_FOUNDATION.md) used 272 MiB for the build tree including the installation. Recheck WAL, storage, memory pressure and swap between runs. Keep only the necessary clusters running. Single-process RSS excludes other backends and cannot estimate peak cluster cost.

The separate CI job uses a disposable public-repository Linux [hosted runner](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) with 14 GB listed disk. Only that hosted workspace uses minimums of 3 GiB before build and 2 GiB for startup. The [runner image manifest](https://raw.githubusercontent.com/actions/runner-images/main/images/ubuntu/Ubuntu2404-Readme.md) lists Flex, Bison and GCC. Verify on hosted execution. No self-hosted or paid runners.
