import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Check, Copy, KeyRound, ShieldCheck, X } from 'lucide-react';
import type { ApiRoute } from '../../../packages/client/index';

export function TheBrand() {
  return (
    <div className="brand">
      <img src="/gate.svg" width="34" height="34" alt="" />
      One Gate
    </div>
  );
}

export function TheCopy({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState('');
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(''), 2200);
    return () => window.clearTimeout(timer);
  }, [result]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult('已复制');
    } catch {
      setResult('请手动选中复制');
    }
  }
  return (
    <button className="copy icon" aria-label={label} title={label} type="button" onClick={copy}>
      {result === '已复制' ? <Check /> : <Copy />}
      {result && <span role="status">{result}</span>}
    </button>
  );
}

export function TheRoute({ route }: { route: ApiRoute }) {
  return (
    <span className="route">
      <code className={'verb ' + route.method}>{route.method}</code>
      <span>
        <strong>{route.name}</strong>
        <code>{route.id}</code>
      </span>
    </span>
  );
}

export function TheNotice({ children }: { children: ReactNode }) {
  return children ? (
    <p className="notice" role="alert">
      {children}
    </p>
  ) : null;
}

export function TheDialog({
  title,
  close,
  children,
  busy,
  permanent = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  busy: boolean;
  permanent?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!permanent && !busy) close();
      }}
    >
      <header>
        <h2 id="dialog-title">{title}</h2>
        {!permanent && (
          <button className="icon" disabled={busy} type="button" aria-label="关闭" onClick={close}>
            <X />
          </button>
        )}
      </header>
      {children}
    </dialog>
  );
}

export function TheLogin({
  busy,
  message,
  login,
  refresh,
}: {
  busy: boolean;
  message: string;
  login: (key: string, code: string) => void;
  refresh?: () => void;
}) {
  return (
    <main className="entry">
      <section className="login">
        <div className="identity">
          <TheBrand />
          <div className="diagram" aria-hidden="true">
            <svg viewBox="0 0 320 220" fill="none">
              <g stroke="currentColor" strokeWidth="1.5">
                <path d="M0 110H320M0 40H58Q78 40 78 60V90Q78 110 98 110H222Q242 110 242 90V60Q242 40 262 40H320" />
                <path d="M0 180H58Q78 180 78 160V130Q78 110 98 110H222Q242 110 242 130V160Q242 180 262 180H320" />
                <circle cx="160" cy="110" r="68" strokeDasharray="2 5" />
              </g>
              <g fill="currentColor">
                <circle cx="38" cy="40" r="4" />
                <circle cx="78" cy="140" r="4" />
                <circle cx="229" cy="109" r="4" />
                <circle cx="279" cy="180" r="4" />
              </g>
            </svg>
            <ShieldCheck />
          </div>
          <div className="protocol">
            OAuth 2.0 <span>/</span> Client Credentials
          </div>
        </div>
        <form
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const data = new FormData(form);
            form.reset();
            login(String(data.get('key')), String(data.get('code')));
          }}
        >
          <h1>登录管理控制台</h1>
          <p>管理应用凭据与接口访问权限</p>
          <label>
            管理员密钥
            <span className="field">
              <KeyRound />
              <input
                name="key"
                type="password"
                autoComplete="off"
                placeholder="请输入管理员密钥"
                required
              />
            </span>
          </label>
          <label>
            动态验证码
            <span className="field">
              <ShieldCheck />
              <input
                name="code"
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="6 位动态验证码"
                required
              />
            </span>
          </label>
          <TheNotice>{message}</TheNotice>
          <button className="primary" disabled={busy} type="submit">
            {busy ? '正在验证…' : '进入控制台'} <ArrowRight />
          </button>
          {refresh && (
            <button type="button" disabled={busy} onClick={refresh}>
              重新连接
            </button>
          )}
        </form>
      </section>
    </main>
  );
}
