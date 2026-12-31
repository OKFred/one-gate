import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { admin, ConsoleError, type ConsoleState } from '../../../packages/client/index';
import './style.css';
import { TheConsole } from './TheConsole';
import { TheBrand, TheLogin } from './TheControls';
import { TheWorkflow, type Mutation, type Overlay } from './TheWorkflow';

type Action = 'initial' | 'login' | 'logout' | 'refresh' | 'save';

function ThePage() {
  const [data, setData] = useState<ConsoleState | null>();
  const [overlay, show] = useState<Overlay>();
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<symbol | null>(null);

  function reset() {
    active.current = null;
    setData(null);
    show(undefined);
    setBusy(false);
    setStatus('');
    setError('');
  }

  async function run(action: Action, change?: Mutation | (() => Promise<void>)) {
    if (active.current) return;
    const id = Symbol();
    active.current = id;
    setBusy(true);
    setError('');
    setStatus('');
    let changed = false;
    try {
      if (change) {
        const result = await change();
        if (id !== active.current) return;
        if (action === 'logout') return reset();
        changed = true;
        if (result && 'secret' in result) show({ kind: 'credentials', value: result });
        else if (action === 'save') {
          show(undefined);
          setStatus('应用已更新');
        }
      }
      const state = await admin.state();
      if (id === active.current) setData(state);
    } catch (reason) {
      if (id !== active.current) return;
      const code = reason instanceof ConsoleError ? reason.status : 0;
      if (code === 401) {
        reset();
        if (action === 'login') setError('管理员密钥或动态验证码不正确，请重新输入。');
        else if (action !== 'initial' && action !== 'logout') setError('登录已过期，请重新登录。');
      } else if (code === 409) {
        show(undefined);
        setError('应用名称重复或信息已变更。请核对刷新后的列表。');
        try {
          const state = await admin.state();
          if (id === active.current) setData(state);
        } catch (refreshError) {
          if (id !== active.current) return;
          if (refreshError instanceof ConsoleError && refreshError.status === 401) reset();
          else setError('应用信息冲突，列表刷新失败。请手动刷新后再操作。');
        }
      } else if (changed) {
        setError('操作已生效，但列表未能刷新。请稍后手动刷新。');
      } else if (code === 429) {
        setError('请求过于频繁，请稍后再试。');
      } else if (code === 400 || code === 422) {
        setError('请检查输入内容是否正确。');
      } else if (action === 'save' && (!code || code >= 500)) {
        show(undefined);
        setError('操作结果未确认，请先刷新列表。如未收到新密钥，可轮换密钥。');
      } else {
        setError('请求未完成，请检查连接或访问权限后重试。');
      }
      if (action === 'initial') setData(null);
    } finally {
      if (id === active.current) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    const start = () => void run('initial');
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) start();
    };
    start();
    window.addEventListener('pagehide', reset);
    window.addEventListener('pageshow', resume);
    return () => {
      window.removeEventListener('pagehide', reset);
      window.removeEventListener('pageshow', resume);
    };
  }, []);

  const authenticated = !!data;
  useEffect(() => {
    if (!authenticated) return;
    const check = () => {
      if (document.visibilityState === 'visible') void run('refresh');
    };
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [authenticated]);

  if (data === undefined)
    return (
      <main className="entry" role="status">
        <TheBrand />
        正在连接…
      </main>
    );
  if (data === null)
    return (
      <TheLogin
        busy={busy}
        message={error}
        login={(key, code) => void run('login', () => admin.login(key, code))}
        refresh={error ? () => void run('initial') : undefined}
      />
    );

  return (
    <>
      <TheConsole
        data={data}
        busy={busy}
        error={overlay ? '' : error}
        status={status}
        refresh={() => void run('refresh')}
        logout={() => void run('logout', admin.logout)}
        show={(value) => {
          setError('');
          setStatus('');
          show(value);
        }}
      />
      {overlay && (
        <TheWorkflow
          overlay={overlay}
          busy={busy}
          error={error}
          routes={data.routes}
          save={(mutation) => void run('save', mutation)}
          close={() => {
            show(undefined);
            if (overlay.kind !== 'credentials') setError('');
          }}
        />
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(<ThePage />);
