# 旧 Label Studio 代码来源与清理记录

本文件记录此前引入的上游代码来源。当前活跃源码已删除 Label Studio SDK、XML 适配器、模板资源和结果转换器；本目录仅保留本文件、说明文件及第三方许可证/NOTICE，不参与构建或运行。

- 旧 SDK 来源：HumanSignal/label-studio-sdk，Git tag `2.1.2`，固定提交 `c20c899aaaa302740dacd46a47e5774bb677561f`。
- 旧编辑器来源：HumanSignal/label-studio `1.23.2`，提交 `df96d79183156e556d91825d15fa7721f1145e1a`。
- 许可证与归属声明保留在本目录的 `LICENSE.label-studio-sdk`、`LICENSE.label-studio` 和 `NOTICE.label-studio`。
- 旧代码及其运行测试已从当前源码树移除；历史记录只用于溯源，不表示平台继续支持 Label Studio XML、编辑器或导出。

当前记录类输入处理位于 `../record-data-adapter/`，按平台自己的格式契约运行。
