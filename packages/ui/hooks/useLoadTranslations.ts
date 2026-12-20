import { useEffect, useState } from 'react';
import { listAllFn } from '@/api/admin/i18n/translation';
import { mergeRemoteTranslations, setUiDefaultTranslations } from './useTranslation';
import zhCN from '../locales/zh-CN';
import enUS from '../locales/en-US';

/**
 * 应用启动时加载多语言数据（不依赖登录状态）
 *
 * 三层确定性优先级合并机制（委托 `@this-time-tech/web-core` `createI18nStore`）：
 *  ① 同步写入 UI 共享默认词典层 `uiDefaultDict`（最低优先级，绝不覆盖各业务 App 静态注入的专属文案 `appStaticDict`）
 *  ② 异步拉取数据库动态文案写入 `remoteDynamicDict`（最高优先级，实现后端热修复覆盖）
 *
 * @returns 是否已完成基础文案加载（本地文案写入后即为 true，不等待接口）
 */
export function useLoadTranslations(): boolean {
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    // ① 同步写入 UI 共享默认词典层，严格保持 uiDefault < appStatic < remoteDynamic 优先级，不覆盖业务专属词典
    setUiDefaultTranslations('zh-CN', zhCN);
    setUiDefaultTranslations('en-US', enUS);

    // 本地文案写入后立即标记为已加载，避免白屏
    setIsLoaded(true);

    // ② 异步拉取数据库动态文案，写入最高优先级 remoteDynamic 层实现后端热修复
    const loadDynamic = async () => {
      try {
        const response = await listAllFn({
          data: { isEnabled: true, application: 'frontend' },
          ignoreAbort: true,
        });

        if (response.data?.ok && response.data?.data) {
          const i18nList = response.data.data as Array<{
            langCode?: string;
            tKey?: string;
            tValue?: string;
          }>;

          const grouped: Record<string, Record<string, string>> = {};
          i18nList.forEach((item) => {
            if (!item?.langCode || !item?.tKey || !item?.tValue) return;
            if (!grouped[item.langCode]) grouped[item.langCode] = {};
            grouped[item.langCode][item.tKey] = item.tValue;
          });

          Object.entries(grouped).forEach(([lang, map]) => mergeRemoteTranslations(lang, map));

          const total = Object.values(grouped).reduce((acc, m) => acc + Object.keys(m).length, 0);
          console.log(
            `✅ 动态文案已 merge，共 ${total} 条覆盖项，涉及 ${Object.keys(grouped).length} 种语言`,
          );
        } else {
          console.warn('⚠️ 获取动态多语言失败：响应数据格式错误');
        }
      } catch (error) {
        console.error('❌ 加载动态多语言失败：', error);
      }
    };

    void loadDynamic();
  }, []);

  return isLoaded;
}
