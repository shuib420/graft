import type { ComponentChildren } from 'preact';

interface NavigationShellProps {
  mobile: boolean;
  onNavigateSettings: () => void;
  children: ComponentChildren;
}

/**
 * Responsive navigation shell.
 * - Mobile: full-screen content
 * - Desktop: sidebar + content area (future: 3-column layout)
 *
 * For Phase 1 this is kept minimal. Full responsive layout
 * with sidebar navigation will be built in Phase 4.
 */
export function NavigationShell({ mobile, onNavigateSettings, children }: NavigationShellProps) {
  if (mobile) {
    // Mobile: single column, content fills screen
    return (
      <div class="app-shell app-shell-mobile">
        {children}
      </div>
    );
  }

  // Desktop: content centered with max-width for readability
  return (
    <div class="app-shell app-shell-desktop">
      <div class="app-main">
        {children}
      </div>
    </div>
  );
}
