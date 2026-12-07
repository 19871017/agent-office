import React from 'react';

export type CliBrandKey = 'claude' | 'codex' | 'opencode' | 'aider' | 'antigravity' | 'grok' | 'api';

export interface CliThemeMeta {
  key: CliBrandKey;
  brandColor: string;
  softBg: string;
  borderTint: string;
  badgeLabel: 'CLI' | 'API';
  displayTag: string;
}

const CLI_THEME_MAP: Record<CliBrandKey, CliThemeMeta> = {
  claude: {
    key: 'claude',
    brandColor: '#D97757',
    softBg: 'rgba(217, 119, 87, 0.14)',
    borderTint: 'rgba(217, 119, 87, 0.38)',
    badgeLabel: 'CLI',
    displayTag: 'Claude Code',
  },
  codex: {
    key: 'codex',
    brandColor: '#10A37F',
    softBg: 'rgba(16, 163, 127, 0.14)',
    borderTint: 'rgba(16, 163, 127, 0.38)',
    badgeLabel: 'CLI',
    displayTag: 'Codex CLI',
  },
  opencode: {
    key: 'opencode',
    brandColor: '#38BDF8',
    softBg: 'rgba(56, 189, 248, 0.14)',
    borderTint: 'rgba(56, 189, 248, 0.38)',
    badgeLabel: 'CLI',
    displayTag: 'OpenCode',
  },
  aider: {
    key: 'aider',
    brandColor: '#14B866',
    softBg: 'rgba(20, 184, 102, 0.14)',
    borderTint: 'rgba(20, 184, 102, 0.38)',
    badgeLabel: 'CLI',
    displayTag: 'Aider',
  },
  antigravity: {
    key: 'antigravity',
    brandColor: '#4F8BFF',
    softBg: 'rgba(79, 139, 255, 0.14)',
    borderTint: 'rgba(79, 139, 255, 0.38)',
    badgeLabel: 'CLI',
    displayTag: 'Antigravity CLI',
  },
  grok: {
    key: 'grok',
    brandColor: '#F59E0B',
    softBg: 'rgba(245, 158, 11, 0.14)',
    borderTint: 'rgba(245, 158, 11, 0.38)',
    badgeLabel: 'CLI',
    displayTag: 'Grok CLI',
  },
  api: {
    key: 'api',
    brandColor: '#A855F7',
    softBg: 'rgba(168, 85, 247, 0.14)',
    borderTint: 'rgba(168, 85, 247, 0.38)',
    badgeLabel: 'API',
    displayTag: 'API Model',
  },
};

/**
 * 根据智能体标识或名称与类型，解析对应的品牌色彩与图标主题
 */
export function getCliTheme(agentIdOrName?: string | null, kind?: 'cli' | 'api'): CliThemeMeta {
  const token = (agentIdOrName || '').toLowerCase();
  if (token.includes('claude')) return CLI_THEME_MAP.claude;
  if (token.includes('codex')) return CLI_THEME_MAP.codex;
  if (token.includes('opencode') || token.includes('open-code')) return CLI_THEME_MAP.opencode;
  if (token.includes('aider')) return CLI_THEME_MAP.aider;
  if (token.includes('antigravity') || token === 'agy' || token.includes('反重力')) {
    return CLI_THEME_MAP.antigravity;
  }
  if (token.includes('grok') || token.includes('gork')) return CLI_THEME_MAP.grok;
  if (kind === 'api') return CLI_THEME_MAP.api;
  if (kind === 'cli') {
    // 未知 CLI 兜底仍保留 CLI 角标，采用天青/翡翠中性色或定制主题
    return {
      ...CLI_THEME_MAP.opencode,
      displayTag: 'CLI',
    };
  }
  return CLI_THEME_MAP.api;
}

export interface CliBrandIconProps {
  agentIdOrName?: string | null;
  kind?: 'cli' | 'api';
  className?: string;
  size?: number;
  color?: string;
}

/**
 * 定制 CLI / API 品牌 SVG 图标（不使用 emoji）
 */
export const CliBrandIcon: React.FC<CliBrandIconProps> = ({
  agentIdOrName,
  kind,
  className = '',
  size = 14,
  color,
}) => {
  const theme = getCliTheme(agentIdOrName, kind);
  const fillColor = color ?? theme.brandColor;

  if (theme.key === 'claude') {
    // Claude Code：Anthropic Claude 官方非对称 12 芒星品牌矢量 Logo
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <path
          fill={fillColor}
          d="m4.714 15.956l4.718-2.648l.079-.23l-.08-.128h-.23l-.79-.048l-2.695-.073l-2.337-.097l-2.265-.122l-.57-.121l-.535-.704l.055-.353l.48-.321l.685.06l1.518.104l2.277.157l1.651.098l2.447.255h.389l.054-.158l-.133-.097l-.103-.098l-2.356-1.596l-2.55-1.688l-1.336-.972l-.722-.491L2 6.223l-.158-1.008l.656-.722l.88.06l.224.061l.893.686l1.906 1.476l2.49 1.833l.364.304l.146-.104l.018-.072l-.164-.274l-1.354-2.446l-1.445-2.49l-.644-1.032l-.17-.619a3 3 0 0 1-.103-.729L6.287.133L6.7 0l.995.134l.42.364l.619 1.415L9.735 4.14l1.555 3.03l.455.898l.243.832l.09.255h.159V9.01l.127-1.706l.237-2.095l.23-2.695l.08-.76l.376-.91l.747-.492l.583.28l.48.685l-.067.444l-.286 1.851l-.558 2.903l-.365 1.942h.213l.243-.242l.983-1.306l1.652-2.064l.728-.82l.85-.904l.547-.431h1.032l.759 1.129l-.34 1.166l-1.063 1.347l-.88 1.142l-1.263 1.7l-.79 1.36l.074.11l.188-.02l2.853-.606l1.542-.28l1.84-.315l.832.388l.09.395l-.327.807l-1.967.486l-2.307.462l-3.436.813l-.043.03l.049.061l1.548.146l.662.036h1.62l3.018.225l.79.522l.473.638l-.08.485l-1.213.62l-1.64-.389l-3.825-.91l-1.31-.329h-.183v.11l1.093 1.068l2.003 1.81l2.508 2.33l.127.578l-.321.455l-.34-.049l-2.204-1.657l-.85-.747l-1.925-1.62h-.127v.17l.443.649l2.343 3.521l.122 1.08l-.17.353l-.607.213l-.668-.122l-1.372-1.924l-1.415-2.168l-1.141-1.943l-.14.08l-.674 7.254l-.316.37l-.728.28l-.607-.461l-.322-.747l.322-1.476l.388-1.924l.316-1.53l.285-1.9l.17-.632l-.012-.042l-.14.018l-1.432 1.967l-2.18 2.945l-1.724 1.845l-.413.164l-.716-.37l.066-.662l.401-.589l2.386-3.036l1.439-1.882l.929-1.086l-.006-.158h-.055L4.138 18.56l-1.13.146l-.485-.456l.06-.746l.231-.243l1.907-1.312Z"
        />
      </svg>
    );
  }

  if (theme.key === 'codex') {
    // Codex CLI：OpenAI 官方六瓣交织花结品牌矢量 Logo
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <path
          fill={fillColor}
          d="M22.282 9.821a6 6 0 0 0-.516-4.91a6.05 6.05 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a6 6 0 0 0-3.998 2.9a6.05 6.05 0 0 0 .743 7.097a5.98 5.98 0 0 0 .51 4.911a6.05 6.05 0 0 0 6.515 2.9A6 6 0 0 0 13.26 24a6.06 6.06 0 0 0 5.772-4.206a6 6 0 0 0 3.997-2.9a6.06 6.06 0 0 0-.747-7.073M13.26 22.43a4.48 4.48 0 0 1-2.876-1.04l.141-.081l4.779-2.758a.8.8 0 0 0 .392-.681v-6.737l2.02 1.168a.07.07 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494M3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085l4.783 2.759a.77.77 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646M2.34 7.896a4.5 4.5 0 0 1 2.366-1.973V11.6a.77.77 0 0 0 .388.677l5.815 3.354l-2.02 1.168a.08.08 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.08.08 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667m2.01-3.023l-.141-.085l-4.774-2.782a.78.78 0 0 0-.785 0L9.409 9.23V6.897a.07.07 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.8.8 0 0 0-.393.681zm1.097-2.365l2.602-1.5l2.607 1.5v2.999l-2.597 1.5l-2.607-1.5Z"
        />
      </svg>
    );
  }

  if (theme.key === 'opencode') {
    // OpenCode：官方双层嵌套几何方框品牌 Logo
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 240 300"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <path d="M180 240H60V120H180V240Z" fill={fillColor} opacity="0.34" />
        <path
          d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z"
          fill={fillColor}
          fillRule="evenodd"
          clipRule="evenodd"
        />
      </svg>
    );
  }

  if (theme.key === 'aider') {
    // Aider：标志性终端 a_ 几何徽标（实体描边优化比例）
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <rect
          x="2.2"
          y="3.2"
          width="19.6"
          height="17.6"
          rx="4"
          stroke={fillColor}
          strokeWidth="1.6"
          strokeOpacity="0.32"
        />
        <path
          d="M6.2 9.4C6.2 7.85 7.45 6.8 9.4 6.8C11.35 6.8 12.5 7.85 12.5 9.6V17.2M12.5 12H8.65C6.9 12 5.8 12.95 5.8 14.5C5.8 16.05 6.95 17.2 8.7 17.2C10.5 17.2 11.75 16.2 12.5 14.9"
          stroke={fillColor}
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M14.8 17.2H18.4"
          stroke={fillColor}
          strokeWidth="2.3"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (theme.key === 'antigravity') {
    // Antigravity CLI：Google Antigravity 官方对称悬浮弧拱矢量 Logo
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <path
          fill={fillColor}
          d="M19.94 20.59c1.09.82 2.73.27 1.23-1.23C16.67 15 17.62 3 12.03 3S7.39 15 2.89 19.36c-1.64 1.64.14 2.05 1.23 1.23c4.23-2.86 3.95-7.91 7.91-7.91s3.68 5.05 7.91 7.91"
        />
      </svg>
    );
  }

  if (theme.key === 'grok') {
    // Grok CLI：xAI Grok 官方标志性黑洞奇点斜切矢量 Logo
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 256 246"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <path
          fill={fillColor}
          d="M63.83 56.843c27.469-27.48 67.635-34.865 101.712-21.87l2.314.917c7.645 2.844 14.309 6.89 19.507 10.651l-28.857 13.342c-26.869-11.286-57.649-3.609-76.435 15.2-25.405 25.414-30.539 69.484-.764 97.96L0 245.764c4.296-5.923 9.457-11.573 14.75-17.178l5.815-6.13 2.608-2.774c15.53-16.655 28.81-33.77 20.496-56.709l-.766-1.98c-14.592-35.497-6.094-77.096 20.928-104.15m156.956-21.587L256 0l-10.128 14.069c-21.094 29.716-30.456 48.424-21.11 88.659l-.065-.065c7.23 30.728-.503 64.803-25.472 89.802-31.478 31.538-81.852 38.558-123.336 10.17l28.923-13.407c26.476 10.41 55.442 5.839 76.26-15.003 20.818-20.844 25.493-51.2 15.03-76.462-1.989-4.79-7.952-5.992-12.125-2.909L98.87 157.755 220.786 35.147z"
        />
      </svg>
    );
  }

  // 第三方 API 模型：云端节点图标
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={fillColor}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M7 18h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.4 9.2 3.8 3.8 0 0 0 7 18z" />
      <circle cx="10" cy="13.5" r="1" fill={fillColor} stroke="none" />
      <circle cx="14.5" cy="13.5" r="1" fill={fillColor} stroke="none" />
      <path d="M11 13.5h2.5" />
    </svg>
  );
};
