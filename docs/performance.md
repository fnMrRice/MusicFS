# 性能与压力测试

先递归检出四个子模块，使用各仓库指定的工具链和依赖。表内命令在对应子模块根目录运行。各场景使用合成数据，桌面保存和服务端曲库测试使用临时目录。无需连接日常使用的 MusicFS 服务或提供平台账号。

| 位置 | 运行命令 | 主要判定 |
| --- | --- | --- |
| [Server 回环 HTTP](../server/docs/validation/performance.md) | `go test -count=1 -v ./tests/integration/catalogload -args -tracks=2000 -clients=16 -requests=1200` | 首页、续页与歌手搜索的预期顺序、完整内容、错误数、吞吐量与 P50/P95/P99 |
| [Server 读写混合](../server/docs/validation/performance.md#本机-http-压测) | 在上条命令末尾加 `-mixed` | 900 次读取与 300 次收藏写入并发执行。回读全部收藏，核对 150 次重放的时间戳和最终条目 |
| [Windows 服务进程](../server/docs/validation/performance.md#windows-长测与句柄归因) | 先按[资源与长期运行](../server/docs/validation/verification.md#资源与长期运行)设置工具路径、轮数与报告位置 | 摘要和指纹任务并行，慢速读取原流与转码。取消后核对文件独占、子进程、缓存、内存和句柄类型 |
| [SQLite 来源曲库](../server/plugins/database/sqlite/library_benchmark_test.go) | `go test -run '^$' -bench '^BenchmarkLibraryQueries$' -benchmem -benchtime=3x ./plugins/database/sqlite` | 千首和万首曲库中的少量选择、筛选统计、排序与分页快照 |
| [Web 状态层](../web/tests/README.md#大曲库性能与压力测试) | `npm run test:perf` | 五万行分页、一万首模拟收藏和十万首队列随机切歌。核对去重、写入并发、通知与回退历史 |
| [桌面播放核心](../client/docs/validation/queue-performance.md) | `cargo test --locked --release -p musicfs-player-core queue_performance -- --ignored --nocapture --test-threads=1` | 随机播放与插队的完整性、并发提交去重和当前项一致性 |
| [桌面队列保存](../client/docs/validation/queue-performance.md) | `cargo test --locked --release -p musicfs-desktop benchmark_queue_persistence -- --ignored --nocapture --test-threads=1` | 一万首入队、写入 JSON、重读并核对顺序与当前位置 |
| [Android 播放队列](../android/README.md#队列压力测试) | `./gradlew :playback:testDebugUnitTest --tests "*PlaybackQueueStressTest" --rerun --info` | 万项顺播，检查每次切歌的选中位置、列表读取及复制次数。Windows 使用 `.\gradlew.bat` |

## 本机对照结果

以下数据取自同一台 Windows 开发机。各行使用各自的测试场景，后台构建、磁盘缓存和运行时调度会影响耗时。计数项可直接用于回归检查。

| 场景 | 观察指标 | 修改前 | 修改后 |
| --- | --- | ---: | ---: |
| [Server 曲库分页与搜索](../server/docs/validation/performance.md#本机对照)，2,000 首、16 并发、1,200 次请求 | 成功请求数/秒 | 16.3 | 227.7 |
| 同一轮 HTTP 压测 | 三个场景中最高的 P95 | 3,090 ms | 189 ms |
| [Web 批量收藏](../web/tests/README.md#大曲库性能与压力测试)，2,000 首 | 模拟写入请求峰值并发数 | 2,000 | 4 |
| [桌面入队并保存](../client/docs/validation/queue-performance.md#本机对照记录)，10,000 首 | 5 次中位耗时 | 3,406.53 ms | 35.83 ms |
| [Android 顺播](../android/README.md#队列压力测试)，10,000 项 | 切歌时复制完整列表的次数 | 9,999 | 0 |

[Windows 40 轮长测](../server/docs/validation/performance.md#windows-长测与句柄归因)覆盖 320 个合成音频、640 个后台任务和 161 个播放会话。最后 13 轮末的句柄数为 450 或 451。静置 90 秒后，文件句柄和 TCP 条目回到基线，新增的 152 个句柄与线程对照吻合。

## 如何复测

1. 记录各子模块提交、工作区差异、系统和工具链。固定电源模式、磁盘与输入规模。分开运行压测、构建和其他重负载程序。
2. 先用默认规模验证行为。测服务端时固定曲库和请求总数，逐步提高并发，再固定并发调整曲库规模。每组重复多轮，比较相同场景的耗时、错误数和分配量。
3. 若服务端吞吐下降，先分开测 SQLite 查询、[扫描调度与 Range 解析](../server/docs/validation/performance.md#定位开销)。若是客户端卡顿，分别检查队列操作与保存、状态通知和实际绘制。
4. 只在稳定的专用机器上设置时间门槛。HTTP 测试可附加 `-max-p95=500ms`，示例数值需依照机器基线调整。数据错误、重复播放、遗漏或超出并发上限应直接判为失败。

## 测量边界

HTTP 测试包含真实鉴权、查询和响应读取。Web 使用模拟接口，Android 顺播使用 JVM，桌面测试没有连接音频设备。浏览器首声、长时间扫描与播放混合负载、真实 NAS、PostgreSQL 和设备功耗需分别验收。[服务端待验收项](../server/docs/validation/README.md) · [Android 设备验收](../android/docs/device-experiences.md)

## 本地回归与部署验收

主仓库根目录可运行以下离线检查。文档检查需要 Python 3 和 ripgrep，版本脚本测试需要 Python 3.11 或更新版本。

```sh
python server/scripts/check-docs.py --workspace
node --test --test-isolation=none scripts/tests/*.test.mjs
python scripts/test-scan-status-snapshot.py
python scripts/test-update-versions.py
```

[扫描进度](../scripts/verify-scan-progress-deployment.mjs)与[跨窗口状态](../scripts/verify-scan-status-deployment.mjs)脚本用于单独验收已有部署，需安装 Edge 和 Web 测试依赖。使用 `node scripts/verify-scan-progress-deployment.mjs [部署目录] [服务地址]` 或对状态脚本传入相同参数。脚本读取部署的登录令牌，只向可信的对应服务使用。默认观察当前普通扫描，空闲时退出。显式传入 `--submit` 才会在空闲时发起一次覆盖已配置本地根的完整扫描，成功后更新曲库。选择持续时间足够观察进度变化的测试目录。
