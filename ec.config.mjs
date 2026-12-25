import {
  defineEcConfig,
  definePlugin,
  pluginFramesTexts,
} from 'astro-expressive-code';
import { addClassName, select, setProperty } from 'astro-expressive-code/hast';

export const JA_FRAME_TEXTS = {
  terminalWindowFallbackTitle: 'ターミナル',
  copyButtonTooltip: 'クリップボードにコピー',
  copyButtonCopied: 'コピーしました',
};

pluginFramesTexts.addLocale('ja', JA_FRAME_TEXTS);

const copyButtonAccessibilityPlugin = definePlugin({
  name: 'copy-button-accessibility',
  hooks: {
    postprocessRenderedBlock: ({ codeBlock, renderData }) => {
      if (codeBlock.props.frame === 'none') {
        addClassName(renderData.blockAst, 'is-frameless');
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
  plugins: [copyButtonAccessibilityPlugin],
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
