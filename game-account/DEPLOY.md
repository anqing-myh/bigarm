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

两款游戏都把普通联机结果记入 `alltime`。大臂仍只记胜负，分数变化为 0。仔仔按注册玩家相对存活名次计算终身天梯分；游客仍可对战，不写入个人战绩或天梯。没有可靠分数快照、或参赛账号有未送达的分数变动时，该局照常游玩、只记胜负。胜负由游戏服务端决定，账号名单在开局固定，观众和游客不计入。重启会清除本游戏的临时房间和游戏会话；用户可借用主站现有登录快速回到游戏。已送达的战绩与磁盘待上报战绩会保留，后者以相同对局 ID 和内容重试。中心明确拒绝的文件标为 `.rejected`，可用 `journalctl -u zaizai.service` 或 `journalctl -u bigarm.service` 查看原因。

Last Dawn 的代码不在本仓库。可在其项目中按接入接口文档配置自己的 `lastdawn` ID、密钥、回调以及独立的待上报目录。

仔仔和大臂的个人主页均位于游戏本站的 `/profile`。首次启动时，游戏会在各自已有的 `XUANTIAN_MATCH_OUTBOX` 目录创建 `profiles.sqlite`，存放北京时间的登录日、房间到访和个人战绩。请将两个文件纳入各自的备份，与主站账号库一起保留；更新脚本不会删除它们。个人主页从功能上线后开始统计：旧战绩仍归主站保管，旧登录日和进出房时间无法回补。旧本地小局迁移后分数变化为 0；服务重启导致未记录退房时间时，仔仔页面会标为未记录。

## 仔仔天梯上线前：核对玄天账号中心版本

本仓库不包含账号中心。已只读核对主站项目源码：支持仔仔 1200 初始分、待迁移检查及基础排行榜，但当前仔仔排行榜分支未输出场次和胜场。部署时须单独确认实际运行的主站版本和迁移是否就绪：

- 只将 `zaizai/alltime` 默认分改为 1200。在主站事务中将该范围内历史的、只收到过零分上报的 1000 分玩家更新为 1200，保留战绩。若发现已有非零上报，先核查这些数据再迁移，不要无条件覆写。主站 `/account`、后端查询和首次写入都使用同一个分数，最低仍为 0；其他游戏不变。
- `GET /api/game/zaizai/players/<id>`（Basic）返回 `{"initialRating":1200,"user":{"id":"<id>"},"seasons":[{"season":"alltime","rating":1216}]}`。已知账号但没有天梯记录时返回 200，`seasons` 可无 `alltime` 项，不能返回 404 或伪造赛季记录。
- `GET /api/game/zaizai/leaderboard?season=alltime`（Basic）返回 `{"initialRating":1200,"season":"alltime","players":[{"userId":"<id>","username":"玩家","rating":1216}]}`，由中心选出按分数降序的前 100 名；未上榜时返回空数组。
- 仔仔结算以赛前分数应用低分保护：1200 分及以下，正分差增加 25%、负分差的绝对值减少 25%；1200 到 1500 分线性递减，1500 分起不再调整。最终分差取整，扣分不穿过 0。不另发每局保底分，不重算历史战绩。主站接受逐玩家分差，不要求零和，无需为这项规则调整计分接口。
- 上报沿用现有 `/matches`，不改赛季键或幂等规则。仔仔使用单实例、单一分数写入方；开局读取主站当前分数、本地限制扣分不穿过 0，故同一对局的本地分数变化与中心应相同。上线验收时用两个账号核对游戏个人页、排行榜及主站 `/account`，包括首次零分上报后仍是 1200、首次非零对局和重复上报。

未升级或响应不合约定时，仔仔不显示替代分数，不生成 Elo 变化，但普通对局和战绩上报仍可用。升级主站后，再通过 `bash zaizai/update.sh` 更新仔仔。大厅的天梯入口位于 `/leaderboard`，无需登录即可查看。

仔仔排行榜向主站取玩家名和 Elo；天梯场次、上分场从本地 SQLite 统计。上分率是上分场除以天梯场次。只计至少两名注册玩家、且实际进行了天梯计分的对局；新对局用 `ladder_scored` 标记，确认计分的零分局也计入分母。历史记录不重算：同局至少有一个非零分差即可确认计分，无法确认的历史零分局只保留在个人战绩。个人主页和主站汇总接口仍统计全部本地对局，胜场定义不变。房间内显示账号中心确认过的分数；非零分变化在上报确认后刷新，等待时显示上次确认的分数。现有上报仍用于中心 Elo 结算和排名，不能直接关闭或删除中心战绩。

仔仔 `/auth/profile` 的 `ladderRank` 取公开榜单前 100 名中的位置（整数 1–100，未上榜或榜单不可用时为 `null`）；上榜时，`ladder` 和名次取自同一快照。主站在自己的 `/api/auth/account` 中为仔仔对象补同名字段即可：以当前会话的账号 ID，在已就绪的 `zaizai/alltime` 榜单中查找，必须与现有榜单共用 `rating DESC, played DESC, user_id` 的前 100 顺序；查找前不能先按用户过滤。仅仔仔上榜时在分数右侧渲染金色的 `#N`，不改其他游戏、战绩库查询或胜场。

主站可在登录后的账号页，从自己的后端调用仔仔 `GET /auth/account-summary?userId=<UUID>`。以主站会话中的账号 UUID 查询，不接受浏览器指定要查询的账号。请求带独立的 `Authorization: Bearer <token>`，在仔仔服务设置 `ZAIZAI_ACCOUNT_SUMMARY_TOKEN`（使用至少 32 个字符的随机值，两端仅服务器保管，不复用游戏写入密钥）。接口未配置时关闭，成功返回 `{"games":12,"wins":4,"achievementCount":3}`，不返回成就列表或对局明细。主站请求失败时显示暂不可用，不伪造 0。接口上线后仍需要主站实现调用及页面展示。
