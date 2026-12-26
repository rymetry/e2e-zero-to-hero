import {
  defineEcConfig,
  definePlugin,
  pluginFramesTexts,
} from 'astro-expressive-code';
import {
  addClassName,
  h,
  select,
  setProperty,
} from 'astro-expressive-code/hast';

export const JA_FRAME_TEXTS = {
  copyButtonTooltip: 'クリップボードにコピー',
  copyButtonCopied: 'コピーしました',
};

pluginFramesTexts.overrideTexts('ja', JA_FRAME_TEXTS);

const FRAME_LABELS = {
  bash: 'ターミナル',
  ts: 'TypeScript（抜粋）',
  text: '出力例',
  json: 'JSON',
  yaml: 'YAML',
  js: 'JavaScript',
  md: 'Markdown',
  markdown: 'Markdown',
};

const LANGUAGES_WITHOUT_TITLE = ['bash', 'text'];
const FILE_NAME = /^[\w@./-]*\.[a-z]\w*$/i;

function assertFileNameTitle({ language, props: { title } }) {
  if (LANGUAGES_WITHOUT_TITLE.includes(language)) {
    throw new Error(
      `${language} のコードブロックには title= を付けられません（title="${title}"）。種類のラベルは自動で付きます。bash の実行条件は先頭の # コメントに、別のラベルは label="..." に書いてください。`,
    );
  }
  if (!FILE_NAME.test(title)) {
    throw new Error(
      `title= にはファイル名だけを書けます（title="${title}"）。説明は label="..." に書いてください。`,
    );
  }
}

function resolveFrameLabel({ language, metaOptions }) {
  const label = metaOptions.getString('label');
  if (label !== undefined) {
    if (label.trim() === '') {
      throw new Error(
        'label= に空の値は指定できません。自動のラベルを使う場合は label= を外してください。',
      );
    }
    return label;
  }
  if (!Object.hasOwn(FRAME_LABELS, language)) {
    throw new Error(
      `言語「${language}」のラベルが決まっていません。ec.config.mjs の FRAME_LABELS に足すか、コードブロックに label="..." を付けてください。`,
    );
  }
  return FRAME_LABELS[language];
}

const codeFramePlugin = definePlugin({
  name: 'code-frame',
  hooks: {
    postprocessRenderedBlock: ({ codeBlock, renderData }) => {
      const { frame, title } = codeBlock.props;
      const label = resolveFrameLabel(codeBlock);
      if (title !== undefined) assertFileNameTitle(codeBlock);
      if (frame === 'none') {
        addClassName(renderData.blockAst, 'is-frameless');
      } else if (!title) {
        select('.header', renderData.blockAst).children = [
          h(
            'span',
            { className: 'frame-label', 'data-pagefind-ignore': '' },
            label,
          ),
        ];
      }
      const copyButton = select('.copy button', renderData.blockAst);
      if (!copyButton) return;
      setProperty(copyButton, 'type', 'button');
      const tooltip = copyButton.properties?.title;
      if (typeof tooltip === 'string' && tooltip.length > 0) {
        setProperty(copyButton, 'aria-label', tooltip);
      }
    },
  },
});

export default defineEcConfig({
  defaultLocale: 'ja',
  cascadeLayer: 'base',
  themes: ['github-light', 'github-dark-default'],
  useDarkModeMediaQuery: false,
  themeCssRoot: 'html',
  themeCssSelector: (theme) =>
    theme.type === 'dark' ? '[data-theme="dark"]' : '[data-theme="light"]',
  plugins: [codeFramePlugin],
  frames: { extractFileNameFromCode: false },
  styleOverrides: {
    borderRadius: '6px',
    borderWidth: '1px',
    borderColor: 'var(--border-hairline)',
    focusBorder: 'var(--accent)',
    codeBackground: ({ theme }) =>
      theme.type === 'dark'
        ? 'var(--bg-elevated, #1b2432)'
        : 'var(--bg-elevated, #ffffff)',
    codeFontFamily: 'var(--font-mono)',
    codeFontSize: '0.875rem',
    codeLineHeight: '1.65',
    uiFontFamily: 'var(--font-sans)',
    uiFontSize: '0.875rem',
    frames: {
      shadowColor: 'transparent',
      frameBoxShadowCssValue: 'none',
      editorTabBarBackground: 'var(--bg-surface)',
      editorTabBarBorderBottomColor: 'var(--border-hairline)',
      editorActiveTabBackground: 'var(--bg-elevated)',
      editorActiveTabForeground: 'var(--text-primary)',
      editorActiveTabIndicatorTopColor: 'var(--accent)',
      editorActiveTabIndicatorBottomColor: 'var(--bg-elevated)',
      terminalTitlebarBackground: 'var(--bg-surface)',
      terminalTitlebarBorderBottomColor: 'var(--border-hairline)',
      terminalTitlebarForeground: 'var(--text-muted)',
      terminalBackground: 'var(--bg-elevated)',
      inlineButtonForeground: 'var(--text-muted)',
      inlineButtonBackground: 'var(--accent)',
      inlineButtonBackgroundIdleOpacity: '0',
      inlineButtonBackgroundHoverOrFocusOpacity: '0.1',
      inlineButtonBackgroundActiveOpacity: '0.18',
      inlineButtonBorder: 'var(--border-control)',
      inlineButtonBorderOpacity: '1',
      tooltipSuccessBackground: '#157347',
      tooltipSuccessForeground: '#ffffff',
    },
  },
});
