# 局域网访问指南

本指南说明如何在 RepoHarbor 中启用、配置和管理局域网（LAN）访问。LAN 访问允许同一网络内的设备通过 HTTPS 使用 RepoHarbor，权限**与本机完全相同**。

> **风险知情：**已配对设备的权限**等同宿主管理员**。它可以修改全部设置（包括 `git_path`、`llm_endpoint`、`default_proxy`、`listen_port`）、读写平台令牌、导入导出配置、浏览文件系统、打开本机文件夹、重启服务器、恢复出厂设置和清空缓存。仅在你信任的网络上启用 LAN 访问，并及时撤销不认识的设备。

## 前提条件

- RepoHarbor 正在运行，可通过 `http://127.0.0.1:8427` 访问。
- 机器至少有一个非 loopback 网络接口（以太网或 Wi-Fi）。
- 端口 **8428** 空闲。端口冲突**失败关闭**——监听器绝不自动换到其他端口。
- 防火墙允许 LAN 内的入站 HTTPS（端口 8428）。

## 如何开启 LAN 访问

1. 打开 `http://127.0.0.1:8427` 的设置页面，找到**局域网访问**面板。
2. 点击**开启**启动设置向导。
3. 从检测到的网卡列表中选择**绑定地址**，或选择**绑定全部网卡**（需要二次确认，并提示暴露面扩大的风险）。
4. 保留默认端口 **8428** 或输入其他端口（不得等于 8427）。
5. 点击**保存并启用**。服务器在证书物料缺失时自动生成自签名 CA 和服务器证书，启动 HTTPS 监听器，并显示服务器证书的 **SHA-256 指纹**。
6. **复制指纹**用于带外核对（见下文）。

## 指纹核对（首次连接）

设备首次连接 `https://<绑定地址>:8428` 时，浏览器会显示证书警告，因为证书是自签名的。

1. 将浏览器显示的指纹与本机面板上的指纹进行比对。
2. 指纹也可通过 `GET /api/lan/cert/fingerprint` 获取（仅 loopback，需要 `X-RepoHarbor-Control: 1` 请求头）。
3. 通过**其他渠道**（当面、电话、聊天）核对指纹——这是防首次连接中间人的**唯一手段**。

> **诚实边界：**指纹带外核对是防首次连接中间人的唯一手段。RepoHarbor 不承诺抵御已失陷的本机管理员或恶意系统 CA。

## 邀请设备

1. 在局域网访问面板中点击**生成邀请码**。
2. 出现一个**一次性邀请码**，格式为五字符一组、以连字符分隔（共 26 个 base32 字符）。邀请码有效期为 5 分钟。
3. 复制邀请码并通过任意渠道发送给设备。同一时间最多只有 **1** 个有效邀请码。
4. 设备在 `https://<绑定地址>:8428/lan/pairing` 的配对页输入邀请码并提交设备名。

> 邀请码是 bearer 秘密。任何持有者都可以开始配对。短 TTL 和单次使用限制了风险，但不要在公开渠道分享。

## 批准设备

1. 设备提交邀请码后，局域网访问面板中出现一条**待批准记录**。
2. 记录显示设备名、来源 IP、请求时间和邀请序号。
3. **设备名可伪造**——请以邀请序号、来源 IP 和时间来识别设备，而非设备名。
4. 点击**批准**或**拒绝**。

设备随后用其 `poll_token` 轮询 `POST /lan/pairing/status`。当收到 `approved` 时，服务器签发会话 cookie 和 CSRF cookie，设备进入完整的 SPA，权限与本机完全相同。

> `poll_token` 是**单次**的。如果 `status` 的响应丢失（网络错误、页面刷新），该设备需要从头重新配对。

## 下载 CA 证书

CA 证书可通过本机面板下载，或通过 `GET /api/lan/cert/ca` 获取（仅 loopback，需要 `X-RepoHarbor-Control: 1` 请求头）。在需要信任自签名 CA 的设备上安装该证书。

## 撤销设备

1. 在**已配对设备**列表中找到要撤销的会话。
2. 点击单个会话的**撤销**，或点击**全部撤销**使所有会话失效。
3. 撤销**立即生效**：该会话的下一次请求返回 `401`，该会话已建立的全部连接在 1 秒内被中止。
4. 已配对设备在其下一次请求时被重定向到配对页。

## 停用 LAN 访问

在局域网访问面板中点击**停用**。此操作会：

- 停止端口 8428 上的 HTTPS 监听器。
- 使**所有**会话失效（每个已配对设备都需要重新配对）。
- 中止所有已建立的连接。
- 写入审计日志。

停用后，owner 可以随时重新启用 LAN。停用不会删除配置或证书物料。

## 宿主暂停之后

当宿主被暂停（通过 `POST /api/server/pause`）时，LAN 访问停止并使所有会话失效。宿主恢复后，**LAN 访问不会自动重启**。owner 必须从设置页面显式重新启用。

## 重启之后

当服务器重启（通过 `POST /api/settings/restart` 或正常进程重启）时，如果 `lan-config.json` 中 `enabled` 为 `true`，LAN 访问**自动恢复**。已配对设备**无需重新配对**——会话在重启后仍然有效。

如果重启导致绑定失败（例如地址不再可用），LAN 失败关闭：`8427` 正常工作，状态端点报告 `last_error`，owner 可以重新启用且无需重新配对。

## 恢复出厂设置之后

恢复出厂设置会删除所有 LAN 物料：`lan-config.json`、`lan-state.json` 和 `lan-tls/` 目录。此后 LAN 访问完全关闭。要再次使用，owner 需要重新配置绑定地址并从头启用。

## Windows 私钥访问控制

在 Windows 上，`<data_dir>/lan-tls/` 中的私钥文件的访问控制列表只授予**当前用户**。这意味着：

- **备份代理**无法读取私钥。
- **更换运行账号**（例如从服务账号切换到其他用户）后，现有证书物料无法加载。需要重新签发证书（`POST /api/lan/cert/resign`）或删除 `lan-tls/` 目录后重新启用 LAN。

## 使用 curl 调用控制面

在 `127.0.0.1:8427` 上调用 `/api/lan/*` 的每个请求都必须携带准入三件套：

1. `X-RepoHarbor-Control: 1` 请求头。
2. loopback 的 `Host`（`127.0.0.1`、`localhost` 或 `[::1]`），且 `Origin` 匹配。
3. `Sec-Fetch-Site` 不为 `cross-site`。

示例——生成邀请码：

```bash
curl -i -X POST http://127.0.0.1:8427/api/lan/invites \
  -H 'X-RepoHarbor-Control: 1' \
  -H 'Origin: http://127.0.0.1:8427' \
  -H 'Sec-Fetch-Site: same-origin'
```

示例——批准待批准请求：

```bash
curl -i -X POST http://127.0.0.1:8427/api/lan/pending/<id>/approve \
  -H 'X-RepoHarbor-Control: 1' \
  -H 'Origin: http://127.0.0.1:8427' \
  -H 'Sec-Fetch-Site: same-origin'
```

## 安全回归矩阵

下表将每条安全不变量（INV-LAN-*）映射到验证它的测试或证据项。

| 不变量 | 测试 / 证据 |
|--------|------------|
| INV-LAN-01 — 默认关闭，显式启用后跨进程保持 | A4（`default_is_disabled`、`env_off_does_not_rewrite_persisted_config`）、A7（`startup_auto_enables_lan_when_persisted`）、B1、B14 |
| INV-LAN-02 — TLS/绑定/配置错误时失败关闭 | A4、A5、A7 + B9 |
| INV-LAN-03 — 8428 端口冲突失败关闭，不顺延 | A7（`port_conflict_fails_closed`）、B9 |
| INV-LAN-04 — 无 HTTP 降级，ALPN 仅 http/1.1 | B3、A5（`alpn_is_http11_only`） |
| INV-LAN-05 — 公开面恰为 5 条端点 | A7（`public_surface_is_exactly_five`、`unauthenticated_non_public_paths_return_401`）、B6 |
| INV-LAN-06 — 控制面在 LAN 上不可达 | A7（`control_plane_is_403_on_lan`）、A10（`owner_endpoints_all_have_require_localhost`）、B7 |
| INV-LAN-07 — 远程 = 本机（parity） | A7（`parity_reuses_create_router`）、既有测试 |
| INV-LAN-08 — `LanAuthenticated` 标记不可被客户端伪造 | A3（`lan_marker_is_not_injectable_by_client`、`missing_connect_info_is_rejected`）、A7（`lan_marker_is_injected_only_after_auth`、`lan_requests_always_carry_connect_info`） |
| INV-LAN-09 — 凭据只存摘要 | A6（`invite_stores_only_digest`、`poll_token_stores_only_hash`、`session_stores_only_hash`） |
| INV-LAN-10 — 常量时间比较 | A6（`constant_time_compare_used`） |
| INV-LAN-11 — 邀请单次、短时效、限量 | A6（`invite_is_single_use`、`expired_invite_is_rejected`、`only_one_valid_invite`） |
| INV-LAN-12 — 批准只能来自 loopback 控制面 | A10（`approve_requires_loopback`）、INV-LAN-06 |
| INV-LAN-13 — poll_token 绑定兑换方、单次 | A6（`status_requires_poll_token`、`poll_token_is_single_use`、`status_without_token_never_sets_cookie`） |
| INV-LAN-14 — 撤销即时生效 | A7（`revoked_session_fails_next_request`、`revoked_session_connection_is_aborted_without_reader`、`revoked_session_stream_is_terminated`、`revoke_all_terminates_all_streams`）、B8 |
| INV-LAN-15 — 会话绝对到期、不续期 | A6（`absolute_expiry_is_enforced`、`no_renewal_path_exists`） |
| INV-LAN-16 — authority 集合被 SAN 覆盖 | A5（`san_covers_authority_set`、`san_drift_fails_closed`）、A7（`authority_set_is_explicit`、`new_address_not_in_san_is_rejected_403`） |
| INV-LAN-17 — 作废触发 | A5（`rotate_calls_session_invalidator`）、A6（`authority_change_invalidates_all`、`sessions_survive_process_restart`）、A10（`disable_revokes_all`、`factory_reset_clears_lan_material`）、A7（`pause_stops_lan_and_revokes_all`） |
| INV-LAN-18 — Host/Origin/Sec-Fetch-Site 强制 | A7（`host_mismatch_is_rejected`、`origin_mismatch_is_rejected`、`cross_site_is_rejected_for_authenticated`、`pairing_page_navigation_allows_cross_site`、`get_without_origin_is_allowed`、`missing_fetch_metadata_on_non_idempotent_is_rejected`） |
| INV-LAN-19 — CSRF 双提交 | A7（`csrf_token_required_for_state_change`、`csrf_is_constant_time`）、A12（`lan_csrf_header_injected`、`lan_csrf_injection_keeps_content_type`、`lan_loopback_requests_unchanged`） |
| INV-LAN-20 — Cookie 属性 | A7（`cookie_attributes_are_strict`、`cookie_path_is_root`、`cookie_is_host_only`） |
| INV-LAN-21 — LAN 限速来源与范围 | A7（`authenticated_requests_bypass_lan_rate_limit`）、A6（`xff_is_ignored`、`missing_connect_info_is_rejected`、`global_limit_caps_ip_rotation`、`no_long_lockout`、`status_has_own_bucket`） |
| INV-LAN-22 — 失败响应统一体 | A6（`invalid_invite_variants_are_indistinguishable`） |
| INV-LAN-23 — 日志无秘密 | A9（`no_secrets_in_logs`） |
| INV-LAN-24 — 导出不含 LAN 秘密 | A4（`export_excludes_lan_secrets`） |
| INV-LAN-25 — 来源 IP/设备名不是身份 | A7（`loopback_source_still_requires_session`） |
| INV-LAN-26 — 不可信字符串清洗，配对页不反射输入 | A6（`device_name_is_sanitized`）、A7（`pairing_page_reflects_no_user_input`）、A12（`lan_device_name_rendered_as_text`） |
| INV-LAN-27 — 本机零回归 | A1、A3（`fs_open_keeps_loopback_guard`）、A12（`lan_loopback_requests_unchanged`） |
| INV-LAN-28 — 测试开关不是安全边界 | A10（源码扫描） |
| INV-LAN-29 — 撤销以连接中止为保证 | A7（`revoked_session_connection_is_aborted_without_reader`、`revoked_session_stream_is_terminated`、`only_sse_responses_are_wrapped`） |
| INV-LAN-30 — 运行时生命周期联动 | A7（`pause_stops_lan_and_revokes_all`、`resume_does_not_auto_restart_lan`、`startup_auto_enables_lan_when_persisted`）、A10（`restart_stops_lan_gracefully_before_spawn`、`factory_reset_clears_lan_material`） |
| INV-LAN-31 — 独立存储，无主库迁移 | A4（`state_store_atomic_write_roundtrip`、`state_store_corrupt_file_fails_closed`） |
| INV-LAN-32 — 控制面准入三件套 | A10（`control_plane_rejects_cross_origin_simple_post`、`control_plane_rejects_missing_custom_header`、`control_plane_rejects_rebinding_host`、`control_plane_accepts_loopback_origin_with_header`、`control_plane_rejects_cross_site_fetch_metadata`）、B11、B12 |
| INV-LAN-33 — LAN 应用不含控制面路由 | A7（`lan_router_does_not_merge_owner_router`、`no_api_lan_route_registered_on_lan_app`）、A10（`owner_router_has_no_fallback`、`owner_router_registers_only_api_lan_paths`、`owner_router_merges_into_create_router_without_panic`） |
| INV-LAN-34 — 配对页不反射任何用户输入 | A7（`pairing_page_reflects_no_user_input`、`pairing_page_has_csp`） |
