import { useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Boxes,
  CirclePause,
  CirclePlay,
  KeyRound,
  LayoutGrid,
  ListTree,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import type { Application, ConsoleState } from '../../../packages/client/index';
import type { Overlay } from './TheWorkflow';
import { TheBrand, TheCopy, TheNotice, TheRoute } from './TheControls';
import './console.css';

interface ConsoleProps {
  data: ConsoleState;
  busy: boolean;
  error: string;
  status: string;
  refresh: () => void;
  logout: () => void;
  show: (overlay: Overlay) => void;
}

const date = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
function moduleName(id: string) {
  return id.includes('.') ? id.slice(0, id.indexOf('.')) : '通用';
}

function TheApplication({
  app,
  busy,
  show,
}: Pick<ConsoleProps, 'busy' | 'show'> & { app: Application }) {
  return (
    <div className="app-row" role="row" data-testid="application">
      <div className="app-name" role="cell">
        <span className="avatar" aria-hidden="true">
          {Array.from(app.name)[0]}
        </span>
        <div>
          <strong>{app.name}</strong>
          <div className="token-id">
            <code>{app.id}</code>
            <TheCopy value={app.id} label="复制客户端 ID" />
          </div>
        </div>
      </div>
      <div role="cell" className="state">
        <span className={app.enabled ? 'pill on' : 'pill'}>
          {app.enabled ? '已启用' : '已停用'}
        </span>
      </div>
      <div role="cell" className="count">
        {app.scopes.length ? (
          <>{app.scopes.length} 个接口</>
        ) : (
          <span className="muted">未授权</span>
        )}
      </div>
      <div role="cell" className="date">
        <time dateTime={app.createdAt}>{date.format(Date.parse(app.createdAt))}</time>
      </div>
      <div className="actions" role="cell">
        <button disabled={busy} onClick={() => show({ kind: 'edit', app })}>
          <SlidersHorizontal />
          编辑授权
        </button>
        <button disabled={busy} onClick={() => show({ kind: 'rotate', app })}>
          <KeyRound />
          轮换密钥
        </button>
        <button disabled={busy} onClick={() => show({ kind: 'toggle', app })}>
          {app.enabled ? <CirclePause /> : <CirclePlay />}
          {app.enabled ? '停用' : '启用'}
        </button>
      </div>
    </div>
  );
}

export function TheConsole({ data, busy, show, logout, refresh, status, error }: ConsoleProps) {
  const [catalog, setCatalog] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('全部状态');
  const [module, setModule] = useState('');
  const { apps, routes } = data;
  const matches = (item: { id: string; name: string }) =>
    [item.id, item.name].some((s) => s.toLowerCase().includes(search.trim().toLowerCase()));
  const results = apps.filter(
    (app) => matches(app) && (filter === '全部状态' || (filter === '已启用') === app.enabled),
  );
  const modules = [...new Set(routes.map((route) => moduleName(route.id)))].sort();
  const items = routes.filter(
    (route) => matches(route) && (!module || moduleName(route.id) === module),
  );
  const title = catalog ? '接口清单' : '应用管理';
  const empty = catalog ? !routes.length : !apps.length;
  const reset = () => {
    setSearch('');
    setFilter('全部状态');
    setModule('');
  };
  const searchLabel = catalog ? '搜索接口' : '搜索应用';
  return (
    <>
      <header className="bar">
        <div className="wrap">
          <TheBrand />
          <span className="project" data-testid="project" title={data.project}>
            {data.project}
          </span>
          <nav aria-label="控制台">
            <button
              aria-current={!catalog ? 'page' : undefined}
              onClick={() => {
                reset();
                setCatalog(false);
              }}
            >
              <LayoutGrid />
              应用管理
            </button>
            <button
              aria-current={catalog ? 'page' : undefined}
              onClick={() => {
                reset();
                setCatalog(true);
              }}
            >
              <ListTree />
              接口清单
            </button>
          </nav>
          <div className="tools">
            <button disabled={busy} onClick={() => show({ kind: 'guide' })}>
              <BookOpen />
              接入指南
            </button>
            <button
              className="icon"
              aria-label="退出登录"
              title="退出登录"
              disabled={busy}
              onClick={logout}
            >
              <LogOut />
            </button>
          </div>
        </div>
      </header>
      <main className="wrap dashboard">
        <div className="intro">
          <div>
            <h1>{title}</h1>
            <p>
              {catalog
                ? '查看可授权的接口和调用地址，使用接口 ID 作为授权范围。'
                : '管理客户端凭据，按应用分配接口访问权限。'}
            </p>
          </div>
          {!catalog && (
            <button className="primary" disabled={busy} onClick={() => show({ kind: 'edit' })}>
              <Plus />
              新建应用
            </button>
          )}
        </div>
        <TheNotice>{error}</TheNotice>
        {status && (
          <p className="success" role="status">
            {status}
          </p>
        )}
        <section className="panel" aria-label={title}>
          <div className="toolbar">
            <span className="field">
              <Search />
              <input
                type="search"
                aria-label={searchLabel}
                placeholder={catalog ? '接口名称或 ID' : '名称或客户端 ID'}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </span>
            {catalog ? (
              <select
                aria-label="接口模块"
                value={module}
                onChange={(e) => setModule(e.target.value)}
              >
                <option value="">全部模块</option>
                {modules.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            ) : (
              <select
                aria-label="应用状态"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option>全部状态</option>
                <option>已启用</option>
                <option>已停用</option>
              </select>
            )}
            <button
              className="icon"
              title="刷新"
              aria-label="刷新"
              onClick={refresh}
              disabled={busy}
            >
              <RefreshCw />
            </button>
          </div>
          {catalog ? (
            <div className="catalog">
              {items.map((route) => {
                const path = '/gateway/' + route.id;
                return (
                  <article key={route.id} data-testid="route">
                    <TheRoute route={route} />
                    <div className="token-id">
                      <code>{path}</code>
                      <TheCopy
                        value={window.location.origin + path}
                        label={'复制接口地址 ' + route.id}
                      />
                    </div>
                    <span className="muted">
                      {apps.filter((app) => app.scopes.includes(route.id)).length} 个应用已授权
                    </span>
                  </article>
                );
              })}
            </div>
          ) : (
            <div role="table" className="applications" aria-label="应用列表">
              <div className="app-row columns" role="row">
                {['应用 / 客户端 ID', '状态', '接口授权', '创建日期', '操作'].map((item) => (
                  <span role="columnheader" key={item}>
                    {item}
                  </span>
                ))}
              </div>
              {results.map((app) => (
                <TheApplication key={app.id} app={app} busy={busy} show={show} />
              ))}
            </div>
          )}
          {!(catalog ? items.length : results.length) && (
            <div className="empty">
              <div className="empty-icon">
                {empty ? catalog ? <ListTree /> : <Boxes /> : <Search />}
              </div>
              {empty ? (
                <>
                  <h2>{catalog ? '暂无可用接口' : '还没有应用'}</h2>
                  <p>
                    {catalog
                      ? '网关发布接口后，即可在此查看授权范围。'
                      : '新建应用后即可获取客户端 ID 和密钥。'}
                  </p>
                  {!catalog && (
                    <button disabled={busy} onClick={() => show({ kind: 'edit' })}>
                      创建第一个应用
                      <ArrowRight />
                    </button>
                  )}
                </>
              ) : (
                <>
                  <h2>没有匹配的{catalog ? '接口' : '应用'}</h2>
                  <button onClick={reset}>清除筛选</button>
                </>
              )}
            </div>
          )}
          <footer className="summary">
            <span>{catalog ? `共 ${items.length} 个接口` : `共 ${results.length} 个应用`}</span>
            <span>
              OAuth 2.0 <i /> Client Credentials
            </span>
          </footer>
        </section>
      </main>
    </>
  );
}
