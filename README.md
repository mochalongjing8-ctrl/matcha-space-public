# MatchaSpace · 抹茶学习空间

学习工具：错题管理、知识盲区记录、复习安排、知识图谱与数学工作台。

本仓库提供脱敏后的 Phase 4 公开源码快照。下载 [matcha-space-source.zip](./matcha-space-source.zip) 并解压即可查看源码和内置示例。个人错题、聊天、照片、内部交接包和旧提交历史不在本快照中。

## 运行

需要 Node.js 22+。在解压后的目录执行：

```sh
npm start
npm test
npm run build
```

打开 http://127.0.0.1:4184/ 。已通过 134 项保留测试和前端构建。可添加内置示例。AI 功能需要自行配置本机 Ollama 与 qwen3-vl:2b；公开快照未提供 API 密钥、在线服务或用户数据。

完整目录将后续按源码结构提交；暂以 ZIP 提供可运行源码。
