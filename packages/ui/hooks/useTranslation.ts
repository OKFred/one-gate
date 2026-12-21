import { createI18nStore, type I18nStore } from '@this-time-tech/web-core';
import { useMemo, useSyncExternalStore } from 'react';
import { authUtils } from '@/utils/auth';

type LangCode = string;
type Translations = Record<string, string>;

interface GlobalState {
  store: I18nStore;
  uiDicts: Record<LangCode, Translations>;
  appDicts: Record<LangCode, Translations>;
  remoteDicts: Record<LangCode, Translations>;
  version: number;
  subscribers: Set<() => void>;
}

const fallbackLangCode = 'en-US';

// 全局共享翻译状态与订阅机制（防止多实例微前端下状态隔离，严格保证 uiDefault < appStatic < remoteDynamic 覆盖优先级）
const globalKey = Symbol.for('__HODOR_TRANSLATION_STATE__');
type GlobalThisWithState = typeof globalThis & {
  [globalKey]?: GlobalState;
};

function createFreshStore(
  uiDicts: Record<LangCode, Translations> = {},
  appDicts: Record<LangCode, Translations> = {},
  remoteDicts: Record<LangCode, Translations> = {},
): I18nStore {
  return createI18nStore({
    defaultLocale: 'zh-CN',
    fallbackLocale: fallbackLangCode,
    uiDefaultDicts: uiDicts,
    appStaticDicts: appDicts,
    remoteDynamicDicts: remoteDicts,
  });
}

const existingState = (globalThis as unknown as GlobalThisWithState)[globalKey];
const globalState: GlobalState =
  existingState && existingState.store
    ? existingState
    : {
        store: createFreshStore(),
        uiDicts: {},
        appDicts: {},
        remoteDicts: {},
        version: 0,
        subscribers: new Set<() => void>(),
      };
(globalThis as unknown as GlobalThisWithState)[globalKey] = globalState;

/**
 * 获取当前用户的偏好语言代码（优先取 userInfo.langCode，兜底降级为 en-US 英语）
 */
export const getPreferredLangCode = (): LangCode => {
  const userInfo = authUtils.getUserInfo();
  return userInfo?.langCode || fallbackLangCode;
};

const notify = () => {
  globalState.version += 1;
  globalState.subscribers.forEach((fn: () => void) => {
    try {
      fn();
    } catch {
      /* noop */
    }
  });
};

/**
 * 写入 UI 基础默认词典层（最低优先级，绝不覆盖业务端 appStatic 词典与后端 remoteDynamic 热修复词典）
 */
export const setUiDefaultTranslations = (langCode: LangCode, map: Translations): void => {
  const lang = langCode || fallbackLangCode;
  const next = { ...(globalState.uiDicts[lang] || {}), ...(map || {}) };
  globalState.uiDicts[lang] = next;
  globalState.store.setUiDefaultDict(lang, next);
  notify();
};

/**
 * 写入后端数据库动态热修复词典层（最高优先级，覆盖 UI 默认词典与业务端静态词典）
 */
export const mergeRemoteTranslations = (langCode: LangCode, map: Translations): void => {
  const lang = langCode || fallbackLangCode;
  const next = { ...(globalState.remoteDicts[lang] || {}), ...(map || {}) };
  globalState.remoteDicts[lang] = next;
  globalState.store.setRemoteDynamicDict(lang, next);
  notify();
};

/**
 * 整表重置指定语言的翻译词典（用于独立测试夹具或强制覆盖）
 */
export const setTranslations = (langCode: LangCode, map: Translations): void => {
  const lang = langCode || fallbackLangCode;
  delete globalState.uiDicts[lang];
  delete globalState.remoteDicts[lang];
  globalState.appDicts[lang] = { ...(map || {}) };
  globalState.store = createFreshStore(
    globalState.uiDicts,
    globalState.appDicts,
    globalState.remoteDicts,
  );
  notify();
};

/**
 * 合并业务端（App / 微前端模块）专属静态词典层（优先级高于 UI 默认词典，低于后端动态热修复词典）
 */
export const mergeTranslations = (langCode: LangCode, map: Translations): void => {
  const lang = langCode || fallbackLangCode;
  const next = {
    ...(globalState.appDicts[lang] || {}),
    ...(map || {}),
  };
  globalState.appDicts[lang] = next;
  globalState.store.setAppStaticDict(lang, next);
  notify();
};

export const clearTranslations = (langCode?: LangCode): void => {
  if (langCode) {
    delete globalState.uiDicts[langCode];
    delete globalState.appDicts[langCode];
    delete globalState.remoteDicts[langCode];
  } else {
    globalState.uiDicts = {};
    globalState.appDicts = {};
    globalState.remoteDicts = {};
  }
  globalState.store = createFreshStore(
    globalState.uiDicts,
    globalState.appDicts,
    globalState.remoteDicts,
  );
  notify();
};

export const getTranslations = (langCode?: LangCode): Translations => {
  const lang = langCode || fallbackLangCode;
  return {
    ...(globalState.uiDicts[lang] || {}),
    ...(globalState.appDicts[lang] || {}),
    ...(globalState.remoteDicts[lang] || {}),
  };
};

/**
 * 创建翻译函数，用于处理消息的多语言替换
 * @param langCode - 语言代码
 * @returns 翻译函数，如果找不到文案则原样返回
 */
export const createTranslator = (langCode?: LangCode) => {
  const language = langCode || fallbackLangCode;

  return (key: string, params?: Record<string, string | number>): string => {
    const translations = getTranslations(language);
    let text = translations[key] || key;
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        text = text.replace(new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, 'g'), String(v));
      });
    }
    return text;
  };
};

// React 18+ 外部状态订阅方式
const subscribe = (callback: () => void) => {
  globalState.subscribers.add(callback);
  return () => globalState.subscribers.delete(callback);
};
const getSnapshot = () => globalState.version;

/**
 * 翻译钩子：依赖用户语言与内存版本进行更新
 * @returns 翻译函数
 */
export const useTranslation = () => {
  const userInfo = authUtils.getUserInfo();
  const langCode = userInfo?.langCode || fallbackLangCode;
  useSyncExternalStore(subscribe, getSnapshot);
  const t = useMemo(() => createTranslator(langCode), [langCode]);

  return t;
};
