import { useState } from 'react';
import { AlertTriangle, KeyRound } from 'lucide-react';
import {
  admin,
  type Application,
  type ApiRoute,
  type Credentials,
} from '../../../packages/client/index';
import { TheCopy, TheDialog, TheNotice, TheRoute } from './TheControls';

export type Overlay =
  | { kind: 'guide' }
  | { kind: 'edit'; app?: Application }
  | { kind: 'toggle' | 'rotate'; app: Application }
  | { kind: 'credentials'; value: Credentials };

export type Mutation = () => Promise<Credentials | { ok: true }>;

interface WorkflowProps {
  overlay: Overlay;
  routes: ApiRoute[];
  error: string;
  busy: boolean;
  close: () => void;
  save: (change: Mutation) => void;
}

function TheEditor({
  app,
  routes,
  busy,
  error,
  close,
  save,
}: Omit<WorkflowProps, 'overlay'> & { app?: Application }) {
  const [name, setName] = useState(app?.name ?? '');
  const [selected, setSelected] = useState(app?.scopes ?? []);
  const unknown = selected.filter((id) => !routes.some((route) => route.id === id));
  return (
    <TheDialog title={app ? '编辑授权' : '新建应用'} close={close} busy={busy}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const clean = name.trim();
          if (!clean || unknown.length) return;
          save(() =>
            app
              ? admin.update({ ...app, name: clean, scopes: selected })
              : admin.create(clean, selected),
          );
        }}
      >
        <label>
          应用名称
          <input
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            required
            placeholder="输入唯一的应用名称"
            autoComplete="off"
            disabled={busy}
          />
        </label>
        <fieldset disabled={busy}>
          <legend>
            接口授权 <small>已选 {selected.length} 项</small>
          </legend>
          <div className="choices">
            {routes.map((route) => (
              <label key={route.id}>
                <input
                  type="checkbox"
                  name="scope"
                  value={route.id}
                  checked={selected.includes(route.id)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked
                        ? [...selected, route.id]
                        : selected.filter((id) => id !== route.id),
                    )
                  }
                />
                <TheRoute route={route} />
              </label>
            ))}
            {!routes.length && <p>网关尚未配置接口。</p>}
          </div>
        </fieldset>
        {unknown.length > 0 && (
          <button
            type="button"
            className="warning"
            disabled={busy}
            onClick={() => setSelected(selected.filter((id) => !unknown.includes(id)))}
          >
            移除已下线的授权项（{unknown.join('、')}）
          </button>
        )}
        {!selected.length && <p className="hint">未授权接口的应用无法获取访问令牌。</p>}
        {app && <p className="hint">保存后，应用需重新获取访问令牌。</p>}
        <TheNotice>{error}</TheNotice>
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || !name.trim() || !!unknown.length}
          >
            {app ? '保存更改' : '创建应用'}
          </button>
        </footer>
      </form>
    </TheDialog>
  );
}

function TheGuide({ routes, close }: Pick<WorkflowProps, 'routes' | 'close'>) {
  const [selectedId, setSelectedId] = useState(routes[0]?.id);
  const route = routes.find((item) => item.id === selectedId);
  const base = window.location.origin;
  const url = base + '/gateway/' + (route?.id ?? ':id');
  return (
    <TheDialog title="接入指南" close={close} busy={false}>
      <section className="guide">
        <p>在应用服务端使用 OAuth 2.0 客户端凭据模式。请勿将密钥放在浏览器代码或 URL 中。</p>
        {routes.length > 0 && (
          <label>
            示例接口
            <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
              {routes.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name} · {id}
                </option>
              ))}
            </select>
          </label>
        )}
        <h3>1. 获取访问令牌</h3>
        <div className="endpoint">
          <code>POST {base}/oauth/token</code>
          <TheCopy value={base + '/oauth/token'} label="复制令牌地址" />
        </div>
        <p>
          使用 HTTP Basic 认证，用户名为客户端 ID，密码为客户端密钥。表单类型为{' '}
          <code>application/x-www-form-urlencoded</code>。
        </p>
        <pre>grant_type=client_credentials{route && `&scope=${encodeURIComponent(route.id)}`}</pre>
        <p>多个授权范围用空格分隔，省略 scope 将申请全部已授权接口。令牌有效期为 300 秒。</p>
        <h3>2. 调用已授权接口</h3>
        <div className="endpoint">
          <code>
            {route?.method} {url}
          </code>
          <TheCopy value={url} label="复制网关地址" />
        </div>
        <p>在请求头中携带令牌。接口路径末尾为授权清单中的接口 ID。</p>
        <pre>Authorization: Bearer &lt;access_token&gt;</pre>
      </section>
    </TheDialog>
  );
}

export function TheWorkflow(props: WorkflowProps) {
  const { overlay, close, busy, save, error, routes } = props;
  if (overlay.kind === 'guide') return <TheGuide routes={routes} close={close} />;
  if (overlay.kind === 'edit') return <TheEditor {...props} app={overlay.app} />;
  if (overlay.kind === 'credentials') {
    const { id, secret } = overlay.value;
    return (
      <TheDialog title="保存应用凭据" close={close} busy={busy} permanent>
        <p className="warning">
          <KeyRound />
          客户端密钥只显示一次。请存入安全的密钥管理工具，关闭后无法再次查看。
        </p>
        <h3>客户端 ID</h3>
        <div className="endpoint">
          <code data-testid="client-id">{id}</code>
          <TheCopy label="复制客户端 ID" value={id} />
        </div>
        <h3>客户端密钥</h3>
        <div className="endpoint">
          <code data-testid="client-secret">{secret}</code>
          <TheCopy label="复制客户端密钥" value={secret} />
        </div>
        <TheNotice>{error}</TheNotice>
        <footer>
          <button className="primary" onClick={close} disabled={busy}>
            已妥善保存
          </button>
        </footer>
      </TheDialog>
    );
  }
  const { app, kind } = overlay;
  const action = kind === 'rotate' ? '轮换' : app.enabled ? '停用' : '启用';
  const message =
    kind === 'rotate'
      ? '原密钥与已签发的令牌将立即失效。请在轮换后更新应用中的密钥。'
      : app.enabled
        ? '已签发的令牌将立即失效，应用将无法获取新令牌。'
        : '应用将可重新申请已授权接口的访问令牌。';
  return (
    <TheDialog title={action + (kind === 'rotate' ? '密钥' : '应用')} close={close} busy={busy}>
      <div className="confirmation">
        <strong>{app.name}</strong>
        <code>{app.id}</code>
      </div>
      <p className="warning">
        <AlertTriangle />
        {message}
      </p>
      <TheNotice>{error}</TheNotice>
      <footer>
        <button type="button" disabled={busy} onClick={close}>
          取消
        </button>
        <button
          className={action === '启用' ? 'primary' : 'danger'}
          disabled={busy}
          onClick={() =>
            save(() =>
              kind === 'rotate'
                ? admin.rotate(app)
                : admin.update({ ...app, enabled: !app.enabled }),
            )
          }
        >
          确认{action}
        </button>
      </footer>
    </TheDialog>
  );
}
