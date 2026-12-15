import { useEffect, useState } from 'react';
import DotGrid from './bits/DotGrid';
import './DotGridBackground.css';

/**
 * The page's ambient ground: React Bits Dot Grid, fixed behind all
 * content. The WebGL shader needs concrete RGB values, so the token
 * colours (--dots, --accent-faint) are read once at mount and passed
 * as props — the palette still lives only in tokens.css. Sections can
 * fade the dots behind their content with --dots-opacity.
 */
export function DotGridBackground() {
  const [colors, setColors] = useState<{ base: string; active: string } | null>(null);

  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    const base = css.getPropertyValue('--dots').trim() || '#2a313c';
    const active = css.getPropertyValue('--accent-faint').trim() || '#7a5a2c';
    setColors({ base, active });
  }, []);

  if (!colors) return null;

  return (
    <div className="dot-grid-bg" aria-hidden="true">
      <DotGrid
        dotSize={2}
        gap={26}
        baseColor={colors.base}
        activeColor={colors.active}
        proximity={120}
        strength={0.5}
        bounce={0.5}
        tension={0.35}
        returnDuration={0.9}
        swell={0.45}
        stretch={0.35}
        glow={0.3}
        shape="circle"
        fade={0.55}
        mouseInteraction={true}
        clickShock={false} /* gentle cursor reaction only */
        intro={true}
      />
    </div>
  );
}
