# 安全政策（SECURITY）

## 报告漏洞

请通过 **GitHub Security Advisories**（仓库 Security 标签 → Report a vulnerability）私下报告，**不要**在公开 issue/PR 中披露细节。

包含：受影响版本（commit/版本号）、受影响面（scheduler/审批/审计链/webhook/委派）、复现步骤或 PoC、影响评估。

## 重点面（本项目特有）

- **审批链**（approvals/decisions/respondPermission）——权限绕过、越权代批
- **webhook 触发面**（F21）——secret 泄露、重放、端口暴露
- **审计链**（哈希链）——篡改、断链、伪造
- **委派链**（delegated chat）——权限继承、跨 bot 越权

## 承诺

- 48 小时内确认收到，7 天内给出初步评估与修复计划。
- 修复发布前不公开细节；修复后将你加入致谢（如你同意）。
