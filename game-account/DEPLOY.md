# 玄天账号：仔仔和大臂部署

两款游戏分别使用账号中心里已登记的 `zaizai` 和 `bigarm` 客户端。游戏不直接读账号数据库。没有配置账号环境变量时，游客照常游玩。

1. 在主站轮换已贴出的三个客户端密钥，保留现有客户端 ID 和回调地址。新密钥只放到服务器环境文件，不进 Git、前端或网站目录。
2. 在服务器以 root 创建配置和战绩目录：

   ```bash
   install -d -m 0700 /etc/xuantian-games
   install -d -m 0755 /var/lib/xuantian-games
   install -d -o www -g "$(id -gn www)" -m 0700 /var/lib/xuantian-games/zaizai-outbox /var/lib/xuantian-games/bigarm-outbox
   touch /etc/xuantian-games/zaizai.env /etc/xuantian-games/bigarm.env
   chmod 0600 /etc/xuantian-games/zaizai.env /etc/xuantian-games/bigarm.env
   nano /etc/xuantian-games/zaizai.env
   ```

   仔仔环境文件：

   ```ini
   XUANTIAN_AUTH_ORIGIN=https://www.xuantiangame.com
   XUANTIAN_CLIENT_ID=zaizai
   XUANTIAN_CLIENT_SECRET=REPLACE_WITH_ROTATED_ZAIZAI_SECRET
   XUANTIAN_REDIRECT_URI=https://zaizai.xuantiangame.com/auth/callback
   XUANTIAN_MATCH_OUTBOX=/var/lib/xuantian-games/zaizai-outbox
   ```

   用 `nano /etc/xuantian-games/bigarm.env` 编辑大臂文件：

   ```ini
   XUANTIAN_AUTH_ORIGIN=https://www.xuantiangame.com
   XUANTIAN_CLIENT_ID=bigarm
   XUANTIAN_CLIENT_SECRET=REPLACE_WITH_ROTATED_BIGARM_SECRET
   XUANTIAN_REDIRECT_URI=https://bigarm.xuantiangame.com/auth/callback
   XUANTIAN_MATCH_OUTBOX=/var/lib/xuantian-games/bigarm-outbox
   ```

3. 分别执行 `systemctl edit zaizai.service` 和 `systemctl edit bigarm.service`，为各自服务添加：

   ```ini
   [Service]
   EnvironmentFile=/etc/xuantian-games/zaizai.env
   ```

   大臂改用 `/etc/xuantian-games/bigarm.env`。保留原有服务用户、工作目录和端口；如服务限制了可写目录，分别放行对应的待上报目录。完成后执行 `systemctl daemon-reload`。
4. 宝塔网站继续用 HTTPS 反代到原端口（仔仔 3100，大臂 3200）。现有根路径反代应覆盖所有 `/auth/` 路由；设置 `proxy_set_header Host $host;`，动态接口和回调不启用缓存。若使用自定义日志格式，避免记录回调的查询字符串。

代码推送后，在服务器执行：

```bash
cd /www/wwwroot/zaizai-deploy
if [ "$(git config --bool --get core.sparseCheckout)" = true ]; then
    git sparse-checkout add game-account
fi
bash zaizai/update.sh
bash bigarm/update.sh
curl -fsS https://zaizai.xuantiangame.com/auth/session
curl -fsS https://bigarm.xuantiangame.com/auth/session
```

未登录的 curl 应返回 `{"enabled":true,"signedIn":false}`。它只确认服务读到配置。再从网页注册或登录，确认回跳后显示账号昵称、刷新仍能继续。让登录玩家与游客完成一局，到主站 `/account` 核对记录是否出现在正确的游戏，再从游戏退出并试一次游客游玩。

两款游戏都把普通联机结果记入 `alltime`，天梯分变化为 0。胜负由游戏服务端决定，账号名单在开局固定，观众和游客不计入。重启会清除本游戏的临时房间和游戏会话；用户可借用主站现有登录快速回到游戏。已送达的战绩与磁盘待上报战绩会保留，后者以相同对局 ID 和内容重试。中心明确拒绝的文件标为 `.rejected`，可用 `journalctl -u zaizai.service` 或 `journalctl -u bigarm.service` 查看原因。

Last Dawn 的代码不在本仓库。可在其项目中按接入接口文档配置自己的 `lastdawn` ID、密钥、回调以及独立的待上报目录。

仔仔和大臂的个人主页均位于游戏本站的 `/profile`。首次启动时，游戏会在各自已有的 `XUANTIAN_MATCH_OUTBOX` 目录创建 `profiles.sqlite`，存放北京时间的登录日、房间到访和个人战绩。请将两个文件纳入各自的备份，与主站账号库一起保留；更新脚本不会删除它们。它们不在站点公开目录，无需创建新系统服务或修改主站数据库。个人主页从功能上线后开始统计：旧战绩仍归主站保管，旧登录日和进出房时间无法回补。房间对局不计排位分；服务重启导致未记录退房时间时，仔仔页面会标为未记录。
