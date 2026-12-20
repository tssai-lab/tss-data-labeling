# 试用账号样本额度

新增日期：2026-12-20。本文描述本次实现和开通步骤，线上账号是否就绪以实际部署及脚本读回核验为准。

## 盐城公司试用约定

- 建议账号：`trialuser01`，统一身份普通用户，不授予标注管理员权限。
- 本次只给这个试用账号配置额度；其他账号沿用原有规则，新建账号也不自动启用额度限制或显示额度卡片。
- 图像、时序、结构化、半结构化分别累计生成 **5000** 个样本，合计上限 20000 个。
- 不设到期时间、不按天或按月重置；多个项目共享同一账号、同一大类的额度。
- 图像单标签和多标签共用图像额度。时序一条待标注曲线算一个样本，不按时间点或窗口数扣减。
- 结构化按生成的记录样本计数，半结构化按生成的文档或记录样本计数，不按实体、关系或字段数扣减。
- 上传原始文件、解析预览和勾选本身不扣额度；正式生成样本时才扣额度。
- 人工和 AI 使用同一批已生成样本，保存草稿、完成、多人标注、修订、重标、重复导出均不重复扣。
- 同一导入中重复生成已存在样本、同一幂等请求重放不重复扣；重新上传另一个批次并产生新样本会扣额度。
- 删除样本或删除、归档项目不返还已使用额度。

## 实现与失败行为

迁移 `V49__account_sample_quotas.sql` 创建按账号和大类保存的上限与累计用量，以及管理员调整记录。
仅显式配置额度的账号受限；已有其他账号不自动获得额度限制。

两条样本写入路径 `ImportService.processBatch()` 和 `NativeTaskService.prepare()` 按实际新增行数计量。
账号级 PostgreSQL 事务锁覆盖跨项目并发及首次配置，样本、用量、幂等回执同事务提交。
额度不足返回 `422 SAMPLE_QUOTA_EXCEEDED`，说明总量、已用、剩余及本次新增数量；本次请求不部分导入。
后台自动生成样本超额时，将批次记录为失败并停止自动重试。预览模式不受生成额度拦截，用户可减少选择后重试。

首次给已有账号设置额度时，会计入该账号各项目当前仍保留的样本；启用前已物理删除的历史样本无法可靠追补。
调整额度只改变上限，不重置累计用量，也不允许设置为低于已用量。新试用账号应在分享密码前配置并读回核验。

## API

`GET /api/labeling/v1/me/sample-quotas`：仅返回登录者自己的额度。未配置账号返回空数组。

```json
{
  "data": [
    {"category":"IMAGE","limitSamples":5000,"usedSamples":12,"remainingSamples":4988},
    {"category":"TIME_SERIES","limitSamples":5000,"usedSamples":0,"remainingSamples":5000},
    {"category":"STRUCTURED","limitSamples":5000,"usedSamples":0,"remainingSamples":5000},
    {"category":"SEMI_STRUCTURED","limitSamples":5000,"usedSamples":0,"remainingSamples":5000}
  ]
}
```

`PUT /api/labeling/v1/admin/users/{actorId}/sample-quotas`：仅标注管理员可调用，须同时填写四类整数上限和原因。

```json
{
  "limits":{"IMAGE":5000,"TIME_SERIES":5000,"STRUCTURED":5000,"SEMI_STRUCTURED":5000},
  "reason":"盐城公司试用，四类各累计 5000 条，不设到期时间"
}
```

该接口不创建统一登录密码、不授予管理权限。配置成功后返回四类最新用量，数据库保存操作者、原因、旧上限和新上限。

## 开通步骤

1. 正常发布包含 V49 和额度接口的后端，再发布显示额度的前端。未部署前不要把账号交付给试用方。
2. 在能够访问统一入口的可信终端执行仓库里的脚本，例如登录服务器后：

   ```bash
   /opt/tss-labeling-service/current/venv/bin/python \
     /opt/tss-labeling-service/current/release/provision_trial_account.py \
     --base-url http://127.0.0.1:8001 \
     --admin-user 你的标注管理员用户名 \
     --username trialuser01 \
     --credentials /root/trialuser01-credentials.json
   ```

   标准发布包已包含脚本，部署后路径为 `/opt/tss-labeling-service/current/release/provision_trial_account.py`。
   使用发布包自带的 Python 3.11 运行，避免服务器系统 Python 版本差异。脚本也已延迟求值类型注解，并兼容 Python 3.8 的路径检查方法。
   管理员密码在终端隐藏输入，不能写到参数、代码或聊天中。无需提供手机号，使用现有用户名注册接口创建普通用户。

3. 脚本先确认额度 API 和管理员身份，再注册普通账号、登录解析 actor、设置四类上限，最后用试用账号读回额度。
   只有私有交付文件中的 `status` 为 `READY` 且 `quotaVerified` 为 `true` 才表示完成。
4. 新账号密码使用随机生成的 12 位小写字母和数字，避开 i、l、o、0、1 等容易混淆的字符。脚本不会把密码打印在日志；账号密码保存到仓库外、权限为 `600` 的 JSON 文件，再由平台负责人交付公司。
   中断后用相同文件重跑可恢复，不会重置同名未知账号的密码或已有用量。
5. 用试用账号登录，检查页面四类总额度均为 5000，再少量生成样本检查仅对应类别的剩余数减少。

脚本只准备操作能力，不代表已在某台服务器完成开通；线上账号、部署版本和额度必须分别核验。
