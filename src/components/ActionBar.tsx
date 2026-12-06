import React from 'react';
import { Download, FolderTree, MoreHorizontal, RotateCcw, Share2 } from 'lucide-react';
import { Menu } from './Menu';

interface ActionBarProps {
  onGenerate: () => void;
  onExplore: () => void;
  onShare: () => void;
  onReset: () => void;
  isGenerating: boolean;
}

export const ActionBar: React.FC<ActionBarProps> = ({ onGenerate, onExplore, onShare, onReset, isGenerating }) => {
  return (
    <footer className="action-bar">
      <div className="action-bar-container">
        <Menu
          placement="up"
          triggerClassName="action-btn btn-secondary"
          triggerTitle="More actions"
          trigger={<MoreHorizontal className="icon-xs" />}
          items={[
            { label: 'Copy share link', icon: <Share2 className="icon-xs" />, onSelect: onShare },
            { label: 'Reset to defaults', icon: <RotateCcw className="icon-xs" />, onSelect: onReset },
          ]}
        />

        <button
          type="button"
          className="action-btn btn-secondary"
          onClick={onExplore}
          title="Preview the generated files (Ctrl + Space)"
        >
          <FolderTree className="icon-xs" />
          <span>Preview files</span>
        </button>

        <button
          type="button"
          className="action-btn btn-primary generate-btn"
          onClick={onGenerate}
          disabled={isGenerating}
          title="Download the project as .zip (Ctrl + Enter)"
        >
          <Download className={`icon-sm ${isGenerating ? 'spin' : ''}`} />
          <span>Download .zip</span>
        </button>
      </div>
    </footer>
  );
};
