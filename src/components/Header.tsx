import React from 'react';
import { BookOpen, Cpu, ExternalLink, Key, RefreshCw, Settings } from 'lucide-react';
import { Menu } from './Menu';

interface HeaderProps {
  rateLimitRemaining?: number;
  onOpenTokenModal: () => void;
  onRefreshOnline: () => void;
  isRefreshing: boolean;
}

/** Only worth mentioning when the user is about to hit GitHub's limit. */
const LOW_RATE_LIMIT = 10;

export const Header: React.FC<HeaderProps> = ({
  rateLimitRemaining,
  onOpenTokenModal,
  onRefreshOnline,
  isRefreshing,
}) => {
  const rateLimitLow = rateLimitRemaining !== undefined && rateLimitRemaining <= LOW_RATE_LIMIT;

  return (
    <header className="site-header">
      <div className="header-container">
        <div className="header-brand">
          <div className="logo-badge">
            <Cpu className="logo-svg" />
          </div>
          <h1 className="brand-title">Zephyr-Startr</h1>
          <span className="brand-subtitle">Project generator for Zephyr RTOS</span>
        </div>

        <div className="header-actions">
          {rateLimitLow && (
            <button type="button" className="ratelimit-warning" onClick={onOpenTokenModal}>
              GitHub API: {rateLimitRemaining} requests left — add a token
            </button>
          )}

          <a
            href="https://docs.zephyrproject.org/latest/develop/getting_started/index.html"
            target="_blank"
            rel="noreferrer"
            className="btn-icon"
          >
            <BookOpen className="icon-sm" />
            <span className="btn-text">Zephyr Docs</span>
          </a>

          <Menu
            triggerClassName="btn-icon"
            triggerTitle="Settings"
            trigger={<Settings className={`icon-sm ${isRefreshing ? 'spin' : ''}`} />}
            items={[
              {
                label: 'Refresh release list',
                icon: <RefreshCw className="icon-xs" />,
                onSelect: onRefreshOnline,
                disabled: isRefreshing,
              },
              { label: 'GitHub API token…', icon: <Key className="icon-xs" />, onSelect: onOpenTokenModal },
              {
                label: 'Zephyr on GitHub',
                icon: <ExternalLink className="icon-xs" />,
                onSelect: () => window.open('https://github.com/zephyrproject-rtos/zephyr', '_blank', 'noopener'),
              },
            ]}
          />
        </div>
      </div>
    </header>
  );
};
