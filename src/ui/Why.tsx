import { useEffect } from 'react';
import ScrollFloat from './bits/ScrollFloat';
import { DEMO_VIDEO_URL } from './config';
import './Why.css';

/**
 * #why — why a live test is hard, and what to do instead. Each line is
 * a React Bits ScrollFloat block, so the text settles in as the user
 * scrolls; under reduced motion every block sits fully visible (the
 * component registers no animation then). The dot grid fades to
 * --dots-opacity 0.35 while this section is on screen, so the text
 * never competes with it.
 */

const LINES = [
  'HearHere reads a printed page through a phone camera.',
  'Trying it live takes a phone running DroidCam, a USB cable to your PC, and a page that never moves.',
  "That's a lot to ask of a judge, so we built a demo you can use right away.",
  'Use the demo below, and watch the video to see it working on a real page.',
];

export function Why() {
  // Fade the dot grid behind the text while this section is on screen.
  useEffect(() => {
    const section = document.getElementById('why');
    if (!section) return;
    const root = document.documentElement;
    const observer = new IntersectionObserver(
      ([entry]) => {
        root.style.setProperty('--dots-opacity', entry.isIntersecting ? '0.35' : '1');
      },
      { threshold: 0.12 },
    );
    observer.observe(section);
    return () => {
      observer.disconnect();
      root.style.setProperty('--dots-opacity', '1');
    };
  }, []);

  return (
    <section id="why" className="why">
      <ScrollFloat
        as="h2"
        containerClassName="why__heading"
        textClassName="why__heading-text"
        effect="float"
        splitBy="words"
        direction="up"
        fromColor="var(--text-muted)"
        animationDuration={0.9}
        distance={90}
        stagger={0.04}
      >
        {"Why you can't easily test it live"}
      </ScrollFloat>
      {LINES.map((line) => (
        <ScrollFloat
          as="p"
          key={line}
          containerClassName="why__line"
          textClassName="why__line-text"
          effect="float"
          splitBy="words"
          direction="up"
          fromColor="var(--text-muted)"
          animationDuration={0.9}
          distance={70}
          stagger={0.015}
        >
          {line}
        </ScrollFloat>
      ))}
      <p className="why__video">
        <a className="why__video-link" href={DEMO_VIDEO_URL} target="_blank" rel="noopener noreferrer">
          Watch the demo video
        </a>
      </p>
    </section>
  );
}
