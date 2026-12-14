#!/usr/bin/env node

import { readdirSync, statSync, readFileSync, writeFileSync, existsSync } from 'fs';
import { join, relative, resolve } from 'path';
import path from 'path';
import { fileURLToPath } from 'url';

// 获取当前文件所在目录
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * 扫描前端多语言使用情况的脚本（增强版）
 * 支持多种输出格式和详细分析
 */

const TRANSLATION_REGEX = /\bt\(\s*['"`]([^'"`]+)['"`]\s*\)/g;

/**
 * 验证是否为有效的翻译键
 * 有效的翻译键必须符合: xxx.yyy 的模式（至少一个点，由字母数字和点组成）
 * 排除: 日期格式、路径、特殊字符等
 */
function isValidTranslationKey(key) {
  // 必须包含至少一个点
  if (!key.includes('.')) return false;

  // 排除日期格式 (YYYY-MM-DD 等)
  if (/\d{4}-\d{2}-\d{2}/.test(key)) return false;

  // 排除时间格式 (HH:mm:ss 等)
  if (/\d{2}:\d{2}/.test(key)) return false;

  // 排除路径 (包含 / 或 \\)
  if (/[\\\/]/.test(key)) return false;

  // 排除 URL 和 @alias
  if (/^[@]|^https?:/.test(key)) return false;

  // 排除只有特殊字符的（如单个 , 或 -）
  if (/^[,\-\s]+$/.test(key)) return false;

  // 必须以字母开头
  if (!/^[a-zA-Z]/.test(key)) return false;

  return true;
}

/**
 * 递归扫描目录获取所有 TSX/TS 文件
 */
function getAllFiles(dir, fileList = []) {
  const files = readdirSync(dir);

  files.forEach((file) => {
    const filePath = join(dir, file);
    const stat = statSync(filePath);

    if (stat.isDirectory()) {
      if (!['dist', 'node_modules', '__tests__'].includes(file) && !file.startsWith('.')) {
        getAllFiles(filePath, fileList);
      }
    } else if (file.endsWith('.tsx') || file.endsWith('.ts')) {
      fileList.push(filePath);
    }
  });

  return fileList;
}

const CONTRACT_I18N_KEYS = new Set([
  'titleKey',
  'labelKey',
  'placeholderKey',
  'helperTextKey',
  'fallbackKey',
  'trueLabelKey',
  'falseLabelKey',
  'confirmMessageKey',
  'successMessageKey',
  'errorMessageKey',
]);

function getAllJsonFiles(dir, fileList = []) {
  if (!existsSync(dir)) return fileList;
  const items = readdirSync(dir);
  for (const item of items) {
    const filePath = join(dir, item);
    const stat = statSync(filePath);
    if (stat.isDirectory()) {
      getAllJsonFiles(filePath, fileList);
    } else if (item.endsWith('.json')) {
      fileList.push(filePath);
    }
  }
  return fileList;
}

function collectContractKeys(node, found) {
  if (Array.isArray(node)) {
    for (const item of node) collectContractKeys(item, found);
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) {
    if (k === 'sortFieldLabelKeys' && v && typeof v === 'object') {
      for (const val of Object.values(v)) {
        if (typeof val === 'string' && isValidTranslationKey(val)) {
          found.push(val);
        }
      }
      continue;
    }
    if (CONTRACT_I18N_KEYS.has(k) && typeof v === 'string' && isValidTranslationKey(v)) {
      found.push(v);
    } else if (v && typeof v === 'object') {
      collectContractKeys(v, found);
    }
  }
}

function extractContractTranslationKeys(filePath) {
  try {
    const content = readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(content);
    const found = [];
    collectContractKeys(parsed, found);
    return found.map((key) => ({
      key,
      line: 1,
      context: `contract:${key}`,
    }));
  } catch (error) {
    console.error(`Error reading contract file ${filePath}:`, error.message);
    return [];
  }
}

/**
 * 从前端文件中提取所有多语言键
 */
function extractTranslationKeys(filePath) {
  try {
    const content = readFileSync(filePath, 'utf-8');
    const keys = [];

    let match;
    TRANSLATION_REGEX.lastIndex = 0;

    while ((match = TRANSLATION_REGEX.exec(content)) !== null) {
      const key = match[1].trim();
      if (key && !key.includes('${') && isValidTranslationKey(key)) {
        const lineNum = content.substring(0, match.index).split('\n').length;
        keys.push({
          key,
          line: lineNum,
          context: match[0],
        });
      }
    }

    return keys;
  } catch (error) {
    console.error(`Error reading file ${filePath}:`, error.message);
    return [];
  }
}

const IGNORED_BUSINESS_KEYS = new Set([
  'i18n',
  'i18n.language',
  'i18n.region',
  'i18n.translation',
  'mail',
  'mail.account',
  'mail.template',
  'mail.action',
  'mail.log',
  'maintenance',
  'maintenance.cache',
  'maintenance.api_docs',
  'maintenance.compliance',
  'maintenance.cron',
  'maintenance.api_task',
  'maintenance.audit_login',
  'maintenance.init',
  // safeFetch 日志命名空间（非 i18n key）
  'cron.executor',
  'ai.config.verify',
  'ai.driver.chat',
  'ai.driver.cloudflare',
  'voice.meeting.create',
  'voice.meeting.join',
  'voice.meeting.end',
  'system',
  'system.auth',
  'system.department',
  'system.menu',
  'system.permission',
  'system.role',
  'system.role_permission',
  'system.user',
  'system.schema_form',
  'system.schema_form_data',
  'oss.config',
  'oss.file',
  'enterprise',
  'enterprise.attendance',
  'enterprise.tenant',
  'enterprise.asset',
  'enterprise.asset.mapping',
  'enterprise.asset.telemetry',
  'enterprise.workflow',
  'enterprise.workflow_config',
  'enterprise.mail',
  'enterprise.mail.edm',
  'personal',
  'personal.profile',
  'personal.mail',
  'personal.mail.preference',
  'admin.base',
  'admin.base.sys_config',
  'admin.base.log',
  'personal.base',
  'personal.base.user_config',
  'ai',
  'ai.config',
  'ai.chat',
  'swarm',
  'swarm.docker',
  'swarm.nodes',
  'swarm.docker_config',
  'admin.mobile',
  'admin.mobile.device',
  'admin.mobile.app',
  'admin.mobile.app_version',
  'admin.mobile.device_app',
  'admin.mobile.async_task',
]);

/**
 * 从后端文件中提取所有多语言键（包括 t() 调用、i18nKey: "..." 和特定前缀 of 错误码字面量）
 */
function extractBackendTranslationKeys(filePath) {
  try {
    const content = readFileSync(filePath, 'utf-8');
    const keys = [];

    const addKey = (key, index) => {
      if (isValidTranslationKey(key) && !IGNORED_BUSINESS_KEYS.has(key)) {
        const line = content.substring(0, index).split('\n').length;
        const lineContent = content.split('\n')[line - 1];
        keys.push({ key, line, context: lineContent.trim() });
      }
    };

    // 1. 正常 t('xxx') 或 t("xxx")
    const tRegex = /\bt\(\s*['"`]([^'"`\s]+)['"`]/g;
    let match;
    while ((match = tRegex.exec(content)) !== null) {
      addKey(match[1].trim(), match.index);
    }

    // 2. ERROR_PRESENTATION_MAP 中的 i18nKey: "xxx"
    const i18nKeyRegex = /\bi18nKey:\s*['"`]([^'"`\s]+)['"`]/g;
    while ((match = i18nKeyRegex.exec(content)) !== null) {
      addKey(match[1].trim(), match.index);
    }

    // 3. 各模块中的多语言键名（匹配特定模块前缀，如 errorHandler. 或 businessType. 等）
    const prefixRegex =
      /['"`]((?:errorHandler|businessType|cron|mail|oss|cache|enterprise|sidebar\.menu)\.[a-zA-Z0-9_\-\.]+)['"`]/g;
    while ((match = prefixRegex.exec(content)) !== null) {
      if (/\bevent:\s*$/.test(content.slice(Math.max(0, match.index - 32), match.index))) continue;
      addKey(match[1].trim(), match.index);
    }

    return keys;
  } catch (error) {
    console.error(`Error reading backend file ${filePath}:`, error.message);
    return [];
  }
}

/**
 * 从前端 locales 目录与 initTranslation.ts 文件中提取所有已定义的多语言键
 */
function extractInitI18nKeys(filePath) {
  const keys = new Set();

  // 1. 扫描前端 packages/ui/locales 与 apps/*/locales 下定义的静态 TS 字典
  try {
    const findLocaleTsFiles = (dir, list = []) => {
      if (!existsSync(dir)) return list;
      const items = readdirSync(dir);
      for (const item of items) {
        const fullPath = join(dir, item);
        const stat = statSync(fullPath);
        if (stat.isDirectory()) {
          if (!item.includes('node_modules') && !item.startsWith('.')) {
            findLocaleTsFiles(fullPath, list);
          }
        } else if (fullPath.includes('locales') && fullPath.endsWith('.ts')) {
          list.push(fullPath);
        }
      }
      return list;
    };

    const platformSrcDir = resolve(__dirname, '../..');
    const localeTsFiles = ['apps/admin', 'apps/enterprise', 'apps/personal', 'packages/ui'].flatMap(
      (root) => findLocaleTsFiles(join(platformSrcDir, root, 'locales')),
    );

    for (const tsFile of localeTsFiles) {
      try {
        const fileContent = readFileSync(tsFile, 'utf-8');
        // 匹配 'key.name': 或 "key.name": 形式的键
        const localeKeyRegex = /['"]([a-zA-Z0-9_.\-]+)['"]\s*:/g;
        let localeMatch;
        while ((localeMatch = localeKeyRegex.exec(fileContent)) !== null) {
          keys.add(localeMatch[1].trim());
        }
      } catch (err) {
        /* ignore */
      }
    }
  } catch (err) {
    console.error('Warning: Error scanning frontend locales:', err.message);
  }

  // 只读解析初始化入口引用的词典和错误常量，不加载数据库或执行服务端模块。
  const visited = new Set();
  function collectTranslations(file) {
    if (visited.has(file)) return;
    visited.add(file);
    const source = readFileSync(file, 'utf8');
    const fields = /\btKey:\s*\w+\.key\b/.test(source)
      ? /\b(?:tKey|key):\s*['"]([^'"]+)['"]/g
      : /\btKey:\s*['"]([^'"]+)['"]/g;
    for (const [, key] of source.matchAll(fields)) keys.add(key);
    for (const [, names, specifier] of source.matchAll(
      /import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/g,
    )) {
      const imported = resolve(path.dirname(file), specifier + '.ts');
      if (/\/translation(?:\/[^/]+)?$/.test(specifier)) {
        collectTranslations(imported);
        continue;
      }
      if (!existsSync(imported)) continue;
      for (const name of names.split(',').map((value) => value.trim())) {
        if (!/^\w+$/.test(name)) continue;
        const fieldPrefix = 'tKey: ' + name + '.';
        // tKey: SomeError.CODE 只认可词典实际引用的常量。
        if (source.includes(fieldPrefix)) {
          const definitions = readFileSync(imported, 'utf8');
          for (const [, property, value] of definitions.matchAll(/\b(\w+):\s*['"]([^'"]+)['"]/g)) {
            if (source.includes(fieldPrefix + property + ',')) keys.add(value);
          }
        }
        // Object.values(...).map() 将供应商错误和双语提示映射为 tKey。
        if (
          source.includes('Object.values(' + name + ')') &&
          /\btKey:\s*\w+\.i18nKey\b/.test(source)
        ) {
          const definitions = readFileSync(imported, 'utf8');
          for (const [, value] of definitions.matchAll(/\bi18nKey:\s*['"]([^'"]+)['"]/g))
            keys.add(value);
        }
      }
    }
  }
  collectTranslations(filePath);
  return keys;
}

/**
 * 生成 Markdown 报告
 */
function generateMarkdownReport(missingKeys, unusedKeys, keyLocations, title) {
  let report = `# ${title}\n\n`;
  report += `生成时间：${new Date().toLocaleString('zh-CN')}\n\n`;

  const usedKeysCount = Object.keys(keyLocations).length;
  const definedKeysCount = usedKeysCount - missingKeys.length + unusedKeys.length;

  report += `## 统计摘要\n\n`;
  report += `- 前端代码中使用的多语言键数：${usedKeysCount}\n`;
  report += `- 数据库中定义的多语言键数：${definedKeysCount}\n`;
  report += `- **缺失的多语言键数：${missingKeys.length}**\n`;
  report += `- **未使用的多语言键数：${unusedKeys.length}**\n\n`;

  if (missingKeys.length > 0) {
    report += `## 缺失的多语言键（${missingKeys.length}个）\n\n`;
    report += `以下是前端代码中使用但未在 initTranslation.ts 中定义的多语言键：\n\n`;

    missingKeys.forEach((key) => {
      const locations = keyLocations[key] || [];
      report += `### \`${key}\`\n\n`;
      report += `**使用次数**：${locations.length}\n\n`;
      report += `**使用位置**：\n`;
      locations.forEach((loc) => {
        report += `- ${loc.file}:${loc.line} - \`${loc.context}\`\n`;
      });
      report += `\n`;
    });
  }

  if (unusedKeys.length > 0) {
    report += `## 已定义但未使用的多语言键（${unusedKeys.length}个）\n\n`;
    report += `以下是在 initTranslation.ts 中定义但前端代码中未使用的多语言键：\n\n`;

    unusedKeys
      .sort()
      .slice(0, 100)
      .forEach((key) => {
        report += `- \`${key}\`\n`;
      });

    if (unusedKeys.length > 100) {
      report += `\n... 以及其他 ${unusedKeys.length - 100} 个\n`;
    }
  }

  return report;
}

/**
 * 生成 JSON 报告
 */
function generateJsonReport(missingKeys, unusedKeys, keyLocations, fileStats) {
  return {
    timestamp: new Date().toISOString(),
    statistics: {
      totalScannedFiles: fileStats.total,
      usedKeysCount: new Set(Object.keys(keyLocations)).size,
      missingKeysCount: missingKeys.length,
      unusedKeysCount: unusedKeys.length,
    },
    missingKeys: missingKeys.map((key) => ({
      key,
      usageCount: (keyLocations[key] || []).length,
      locations: (keyLocations[key] || []).map((loc) => ({
        file: loc.file,
        line: loc.line,
        context: loc.context,
      })),
    })),
    unusedKeys: unusedKeys.sort(),
  };
}

/**
 * 主函数
 */
async function main() {
  const args = process.argv.slice(2);
  const outputFormat = args.includes('--json') ? 'json' : 'markdown';
  const outputPath = args.find((arg) => arg.startsWith('--output='))?.split('=')[1];

  const baseDir = resolve(__dirname, '../..');
  const initI18nPath = join(baseDir, 'packages/core/db/initTranslation.ts');

  const defaultOutputPath =
    outputFormat === 'json'
      ? join(__dirname, 'i18n-scan-report.json')
      : join(__dirname, 'i18n-scan-report.md');

  const finalOutputPath = outputPath || defaultOutputPath;

  console.log('='.repeat(50));
  console.log('多语言扫描工具（增强版）');
  console.log('='.repeat(50) + '\n');

  // 1. 扫描前端代码
  const platformSrcDirs = [
    join(baseDir, 'apps/admin'),
    join(baseDir, 'apps/enterprise'),
    join(baseDir, 'apps/personal'),
    join(baseDir, 'packages/ui'),
    join(baseDir, 'packages/client'),
  ];
  console.log(`📁 扫描前端代码目录: \n${platformSrcDirs.map((d) => '  - ' + d).join('\n')}`);

  const files = [];
  platformSrcDirs.forEach((dir) => {
    try {
      const filesInDir = getAllFiles(dir);
      files.push(...filesInDir);
    } catch (err) {
      console.warn(`⚠️ Warning: Failed to scan directory ${dir}:`, err.message);
    }
  });
  console.log(`✓ 找到 ${files.length} 个 TS/TSX 文件\n`);

  const usedKeys = new Set();
  const keyLocations = {};

  // 1b. 扫描顶层共享契约 JSON 中的多语言键
  const contractsResourcesDir = resolve(baseDir, 'packages/contracts/src/resources');
  const contractJsonFiles = getAllJsonFiles(contractsResourcesDir);
  contractJsonFiles.forEach((filePath) => {
    const keyData = extractContractTranslationKeys(filePath);
    const relativePath = relative(baseDir, filePath);
    keyData.forEach((item) => {
      usedKeys.add(item.key);
      if (!keyLocations[item.key]) {
        keyLocations[item.key] = [];
      }
      keyLocations[item.key].push({
        file: relativePath,
        line: item.line,
        context: item.context,
      });
    });
  });
  console.log(`✓ 扫描 ${contractJsonFiles.length} 个契约 JSON 文件\n`);

  files.forEach((filePath) => {
    const keyData = extractTranslationKeys(filePath);
    const relativePath = relative(baseDir, filePath);

    keyData.forEach((item) => {
      usedKeys.add(item.key);
      if (!keyLocations[item.key]) {
        keyLocations[item.key] = [];
      }
      keyLocations[item.key].push({
        file: relativePath,
        line: item.line,
        context: item.context,
      });
    });
  });

  // 2. 扫描后端代码
  const serverDirs = [
    join(baseDir, 'packages/core'),
    join(baseDir, 'packages/admin'),
    join(baseDir, 'packages/enterprise'),
    join(baseDir, 'packages/personal'),
    join(baseDir, 'apps/api/src'),
  ];
  console.log(`📁 扫描后端代码目录: \n${serverDirs.map((d) => '  - ' + d).join('\n')}`);
  const serverFiles = [];
  serverDirs.forEach((dir) => {
    try {
      const filesInDir = getAllFiles(dir).filter(
        (file) =>
          !file.split(path.sep).join('/').includes('db/migrations') &&
          !file.split(path.sep).join('/').includes('db/init') && // 排除 initTranslation.ts etc 自身以避免循环自检测
          !file.includes('translation') && // 排除 translation 定义文件
          file.endsWith('.ts'),
      );
      serverFiles.push(...filesInDir);
    } catch (err) {
      console.warn(`⚠️ Warning: Failed to scan directory ${dir}:`, err.message);
    }
  });
  console.log(`✓ 找到 ${serverFiles.length} 个后端 TS 文件\n`);

  serverFiles.forEach((filePath) => {
    const keyData = extractBackendTranslationKeys(filePath);
    const relativePath = relative(baseDir, filePath);

    keyData.forEach((item) => {
      usedKeys.add(item.key);
      if (!keyLocations[item.key]) {
        keyLocations[item.key] = [];
      }
      keyLocations[item.key].push({
        file: relativePath,
        line: item.line,
        context: item.context,
      });
    });
  });

  console.log(`✓ 扫描完成，累计找到 ${usedKeys.size} 个独立的多语言键\n`);

  // 扫描 initTranslation.ts
  console.log(`📋 扫描多语言定义: ${initI18nPath}`);
  const definedKeys = extractInitI18nKeys(initI18nPath);
  console.log(`✓ 找到 ${definedKeys.size} 个已定义的多语言键\n`);

  // 找出缺失和未使用的键
  const missingKeys = Array.from(usedKeys)
    .filter((key) => !definedKeys.has(key))
    .sort();
  const unusedKeys = Array.from(definedKeys).filter((key) => !usedKeys.has(key));

  console.log(`\n📊 分析结果：`);
  console.log(`  ✗ 缺失的键: ${missingKeys.length} 个`);
  console.log(`  ✗ 未使用的键: ${unusedKeys.length} 个`);
  console.log(`  ✓ 完整的键: ${usedKeys.size - missingKeys.length} 个\n`);

  // 生成报告
  let report;
  if (outputFormat === 'json') {
    report = JSON.stringify(
      generateJsonReport(missingKeys, unusedKeys, keyLocations, {
        total: files.length + serverFiles.length,
      }),
      null,
      2,
    );
  } else {
    report = generateMarkdownReport(missingKeys, unusedKeys, keyLocations, '多语言扫描报告');
  }

  // 写入文件
  writeFileSync(finalOutputPath, report, 'utf-8');
  console.log(`💾 报告已保存到: ${finalOutputPath}`);
  console.log('\n' + '='.repeat(50) + '\n');

  // 如果指定了阻断标志且存在缺失的多语言键，则抛错并退出进程
  const failOnMissing = args.includes('--fail-on-missing') || args.includes('--ci');
  if (failOnMissing && missingKeys.length > 0) {
    console.error(
      `❌ 错误: 发现 ${missingKeys.length} 个缺失的多语言翻译键，请在前端 packages/ui/locales/ 或相应 app/locales/ 的 TS 字典中显式补充定义：`,
    );
    missingKeys.forEach((key) => {
      const locations = keyLocations[key] || [];
      console.error(`  - 键名: \x1b[31m${key}\x1b[0m`);
      locations.forEach((loc) => {
        console.error(`    位置: ${loc.file}:${loc.line} - \`${loc.context}\``);
      });
    });
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('❌ 发生错误:', error);
  process.exit(1);
});
