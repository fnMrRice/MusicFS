# 启动 MusicFS

先完整解压安装包。运行时不需要 Go、Node.js 或 npm。

- **Windows**：双击根目录的 `start.bat`。
- **Linux**：在安装目录运行 `sh ./start.sh`。

首次启动会把 `configs/server.example.yaml` 复制为 `configs/server.yaml`，已有配置会保留。自行打开 <http://127.0.0.1:8080>，输入登录令牌登录；服务默认只监听本机，保持启动窗口打开，按 Ctrl+C 停止。启动失败时错误信息保留在窗口中。

## 登录令牌

启动脚本优先使用环境变量 `MUSICFS_ACCESS_TOKEN`。未设置时，先读取 `configs/access-token.txt`；只有旧版 `configs/admin-token.txt` 时，继续使用旧文件。新安装首次生成令牌并写入 `configs/access-token.txt`，以后复用该文件；Windows 会复制令牌到剪贴板，Linux 新建令牌文件仅允许当前用户读写。若使用外部环境变量，不修改令牌文件或剪贴板。令牌文件是本机明文凭据，请勿分享、打包或提交到 Git。

从旧版升级时，若原先通过环境变量注入令牌，请将变量名从 `MUSICFS_ADMIN_TOKEN` 改为 `MUSICFS_ACCESS_TOKEN`。服务端和各播放端升级后，用同一令牌重新登录。更换令牌并重启服务会让所有设备的旧登录失效。

## 加入音乐

首次启动时，Server 自动发现随包插件。缺少目录或工具路径的实例显示 `pending_configuration`，可以先登录 Web 配置。已禁用的插件或实例需要在「设置 → 插件管理」启用并重启服务。宿主配置在 `configs/server.yaml`，每个插件的实例列表在 `<dataRoot>/plugin-config/<插件ID>.yaml` 的 `instances` 中。安装包默认使用 `data/plugin-config/`。

本地音乐目录使用以下流程：

1. 在「设置 → 插件管理 → 本地文件读取 → 配置 → 可读目录」添加目录，例如标识 `collection`、服务器路径 `D:/Music`。保存后，普通本地音乐可以选择 `local://collection`。远程位置使用对应读取插件 YAML 的 `locations`，重启服务后以 `resource://位置ID` 出现。升级已有部署时，将原先用于扫描的本机路径添加到可读目录，再重新选择扫描根。
2. 打开「设置 → 音乐源 → 本地音乐 → 添加本地目录」，选择已授权的根或子目录，设置名称和查找选项。默认递归全部子目录，跳过隐藏项和带 `.nomedia` 标记的目录。可在「高级选项」限制深度，0 表示不限。保存后 Web 自动发起扫描。扫描根与查找选项写入 `musicfs.plugin.source.localfiles.yaml`。删除扫描目录会保留文件和原有读取授权。
3. 扫描完成后打开「曲目列表」。要重新读取歌曲信息、封面和歌词，点击目录行的「刷新」。标题行的「刷新」会为每个目录分别提交任务，可在任务队列查看进度。手动选定的资料会保留。[目录授权与插件配置](https://github.com/fnMrRice/MusicFS-server/blob/main/docs/plugins/plugin-configuration.md)

也可使用包内脚本。Windows 扫描示例（启动时未使用外部环境变量令牌）：

```powershell
$env:MUSICFS_ACCESS_TOKEN = (Get-Content ./configs/access-token.txt -Raw).Trim()
./scripts/scan.ps1 -ProviderID b1548e96-3081-5c9c-8376-bf290e369d51
```

示例使用随包本地音乐实例的 UUID；如果更换过实例，使用实际实例 ID。若启动时使用了外部环境变量，在扫描终端使用该值。Linux 可以用 PowerShell 7 运行 `scripts/scan.ps1`，或通过管理 API 发起扫描。参数和 API 用法见源码仓库的 [运行说明](https://github.com/fnMrRice/MusicFS-server/blob/main/docs/operations/running.md)；本地目录管理以较新的[插件配置说明](https://github.com/fnMrRice/MusicFS-server/blob/main/docs/plugins/plugin-configuration.md)为准。

## 合并歌曲与重复识别

在「曲目列表」勾选两首或更多歌曲，点击「合并歌曲」并确认，即可把它们关联到同一首歌曲。合并后展开「n 个来源版本」查看各个来源，也可以单独播放或解除关联。合并与解除只改变曲库中的关联，不移动、删除或改写音乐文件；这些操作由 Server 提供，不依赖重复识别插件。

在「设置 → 插件管理」展开标准重复识别插件，可调整自动识别开关、最低匹配分数，或点击「立即识别」。先保存修改，再执行识别。自动识别会在曲库变化后运行；在「曲目列表 → 重复识别」查看候选，确认合并或标记「不是同一录音」。插件只提出候选，不自动合并。设置页由插件声明，Web 通用展示输入框、数字框、开关、选择框和操作按钮。

## 音频与其他配置

点击曲目名称旁的播放图标或曲目名称即可播放，底部播放器控制暂停与进度。「播放全部」需等完整列表读取结束才可用。

客户端支持源格式时，PCM16 WAV、MP3 和原生 FLAC 可直接播放。启用 `musicfs.plugin.decoder.ncm` 及其实例后，NCM 内的 MP3 和 FLAC 也可按客户端能力直接交付。需要转码或补充格式探测时，请另行安装 FFmpeg 和 ffprobe。

停服后在 `data/plugin-config/musicfs.plugin.decoder.ffmpeg.yaml` 填写两个工具的实际路径。已有实例请保留原 `instanceId`，只更新对应配置。下面使用 Linux 路径，Windows 可填写 `D:/Tools/ffmpeg/bin/ffmpeg.exe` 和同目录的 `ffprobe.exe`。

```yaml
instances:
  - instanceId: 16b003e5-1bab-52bb-be10-0e83ec1c40ea
    enabled: true
    config:
      ffmpegPath: /usr/bin/ffmpeg
      ffprobePath: /usr/bin/ffprobe
```

重启后在「设置 → 插件管理」检查 FFmpeg 实例状态，按需刷新已有目录的元数据。

`webRoot` 已指向 `../web`，无需另外运行 Web 服务。如端口被占用，修改 `listen` 和 `allowedOrigins`，然后打开新地址。安装包不含 `docs/`，其他说明见源码仓库的 [配置说明](https://github.com/fnMrRice/MusicFS-server/blob/main/docs/operations/configuration.md)、[NCM 说明](https://github.com/fnMrRice/MusicFS-server/blob/main/docs/playback/ncm.md)和[部署说明](https://github.com/fnMrRice/MusicFS-server/blob/main/docs/operations/deployment.md)。远程访问需配置 TLS；默认启动脚本面向本机运行。
