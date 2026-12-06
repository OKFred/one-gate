import fs from "node:fs";
import typescriptEslint from "@typescript-eslint/eslint-plugin";
import prettier from "eslint-plugin-prettier";
import globals from "globals";
import path from "node:path";
import { fileURLToPath } from "node:url";
import js from "@eslint/js";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const compat = new FlatCompat({
  baseDirectory: __dirname,
  recommendedConfig: js.configs.recommended,
  allConfig: js.configs.all,
});

const anyBaselinePath = path.resolve(
  __dirname,
  "../scripts/any-ratchet-baseline.json"
);
const anyBaseline = JSON.parse(fs.readFileSync(anyBaselinePath, "utf8"));
const legacyAnyFiles = Object.keys(anyBaseline)
  .filter((file) => file.startsWith("server/"))
  .map((file) => file.slice("server/".length));
const mailTransportModules =
  "/^(nodemailer|worker-mailer|hono\\u002Fadapter)(\\u002F|$)/";

export default [
  {
    ignores: [
      "**/dist",
      "**/node_modules",
      "**/.wrangler",
      "**/.vitest",
      "**/*.d.ts",
      "**/swagger-ui-bundle.js",
      "**/public",
      "**/*.sh",
      "**/*.md",
    ],
  },
  ...compat.extends(
    "eslint:recommended",
    "plugin:@typescript-eslint/recommended",
    "prettier"
  ),
  {
    plugins: {
      "@typescript-eslint": typescriptEslint,
      prettier,
    },

    languageOptions: {
      globals: {
        ...globals.node,
      },

      ecmaVersion: "latest",
      sourceType: "module",

      parserOptions: {
        parser: "@typescript-eslint/parser",
      },
    },

    rules: {
      "no-unused-vars": "off",
      "no-empty": ["error", { allowEmptyCatch: true }],
      "@typescript-eslint/no-empty-object-type": [
        "error",
        { allowInterfaces: "always" },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          ignoreRestSiblings: true,
          caughtErrors: "none",
          destructuredArrayIgnorePattern: "^_",
        },
      ],
      "prettier/prettier": [
        "error",
        {
          endOfLine: "lf",
        },
      ],
    },
  },
  {
    files: ["packages/admin/src/mail/action/**/*.ts"],
    ignores: ["packages/admin/src/mail/action/transport.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "nodemailer",
                "nodemailer/**",
                "worker-mailer",
                "worker-mailer/**",
                "hono/adapter",
                "hono/adapter/**",
              ],
              message: "SMTP SDK 与运行时选择只允许放在邮件传输适配层。",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        ...[
          `ImportExpression[source.value=${mailTransportModules}]`,
          `ImportExpression[source.expressions.length=0][source.quasis.0.value.cooked=${mailTransportModules}]`,
          `CallExpression[callee.name='require'][arguments.0.value=${mailTransportModules}]`,
          `CallExpression[callee.name='require'][arguments.0.expressions.length=0][arguments.0.quasis.0.value.cooked=${mailTransportModules}]`,
        ].map((selector) => ({
          selector,
          message: "加载 SMTP SDK 与运行时入口只允许在邮件传输适配层。",
        })),
        {
          selector: "CallExpression[callee.name='getRuntimeKey']",
          message: "运行时选择只允许放在邮件传输适配层。",
        },
        {
          selector:
            "UnaryExpression[operator='typeof'][argument.name='process']",
          message: "Node 运行时探测只允许放在邮件传输适配层。",
        },
        {
          selector:
            "MemberExpression[object.name='process'][property.name=/^(versions|release)$/]",
          message: "Node 运行时探测只允许放在邮件传输适配层。",
        },
        {
          selector:
            "MemberExpression[object.name='process'][property.value=/^(versions|release)$/]",
          message: "Node 运行时探测只允许放在邮件传输适配层。",
        },
      ],
    },
  },
  ...(legacyAnyFiles.length > 0
    ? [
        {
          files: legacyAnyFiles,
          rules: {
            "@typescript-eslint/no-explicit-any": "warn",
          },
        },
      ]
    : []),
];
