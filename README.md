# 轨谱 OrbitChart

OrbitChart 1.7.0 是 Windows x64 本地舞萌谱面工坊，可导入、编辑 Simai 谱面，运行无理检测，播放带配乐的谱面并导出 MP4 回放。应用支持独立流速、打击音分组开关、实时达成率和 TAP / HOLD / TOUCH / SLIDE / BREAK 五类音符统计，以及可分别开关的判定分区边界和区号。开启「模拟双手」可在预览与录制中查看出张、慢速 Slide 换手、Touch 掌幅和实际消轨。双手按当前谱面规划，以 60 Hz 读取外键和触区，实时显示 Critical Perfect 至 Miss 的五档判定。原速已通过《Our Wrenally》等多张 14+ 的整谱 AP 复判。

播放时右侧编辑器自动跟随并高亮当前谱句，点击或选中源码时继续播放，修改源码时暂停。点击行号从该行播放，修改花括号里的分拍数可等时换算整段。「导出谱包」会把全部难度、已绑定的原始配乐和曲绘打包成可重新导入的 ZIP。

圆盘在预览、全屏和视频中始终居中。判定圈的八个白点标出按键中心，TAP 的弧形提示线随音符向外移动，向两侧逐渐淡出。曲库内全部 1,797 个条目附离线曲绘。预览、全屏和导出共用曲绘亮度设置，导入带封面的 ZIP 或 ADX 即可绑定自制谱曲绘。实时播放跟随显示器刷新率。MP4 默认 1920 × 1080、60 帧/秒，另可选择 1080p120、1440p60 或 1440p120，配乐和打击音以 48 kHz 立体声混录。

## 在 Windows 上运行

完整克隆本仓库，然后双击 [OrbitChart.exe](outputs/OrbitChart/OrbitChart.exe)。程序自带 Python 运行环境，使用本机 Microsoft Edge 或 Chrome 打开界面。

[使用说明](outputs/OrbitChart/使用说明.txt) · [曲库、音效与第三方组件来源](outputs/OrbitChart/来源.txt)

## 仓库内容

| 路径 | 内容 |
| --- | --- |
| `outputs/OrbitChart/app` | Windows 启动器源码、本地服务、Simai 谱面解析 |
| `outputs/OrbitChart/ui` | 工作台、播放器、音效、达成率及视频导出 |
| `outputs/OrbitChart/engine` | 无理检测及判定模型 |
| `outputs/OrbitChart/library` | 截至日版 MAGiCAL 的曲库快照，含 1,975 张 MASTER / Re:MASTER 谱面和 1,797 个条目的本地配乐 |
| `outputs/OrbitChart/runtime` | Windows 运行环境 |
| `work` | 发行包构建与流速、达成率回归脚本 |

在 Windows 仓库根目录运行 `node work/speed-check.cjs` 和 `node work/achievement14_qa.cjs` 可检查流速和计分模型。运行 `python work/bundle_audio.py` 可重建并校验完整的便携 ZIP 包。已安装 Playwright 和 Microsoft Edge 的开发环境还可运行 `node work/replay-layout-check.cjs`，检查桌面、窄窗口和全屏的圆心位置。
