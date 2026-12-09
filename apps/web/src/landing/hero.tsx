import { useCallback, useRef } from "react";
import { ChainlinkBackground } from "@/components/ui/ChainlinkBackground";
import Dither from "@/components/ui/Dither";
import { FindCustomersTools } from "@/components/ui/FindCustomersTools";
import TextScrambler, { type TextScramblerHandle } from "@/components/ui/TextScrambler";
import './hero.css'

export function Hero() {
  const scramblerRef = useRef<TextScramblerHandle>(null);

  // Pulling the chain scrambles the headline in reading order: the further it is
  // stretched, the more of the leading letters flip. Letting go clears it.
  const handleChainPull = useCallback((progress: number) => {
    if (progress <= 0) {
      scramblerRef.current?.clearScramble();
    } else {
      scramblerRef.current?.scrambleProgress(progress);
    }
  }, []);

  return (
    // No overflow clipping here. The scrambling headline scales up past its own
    // box, and a section-level clip trimmed the enlarged letters and their
    // outlines. The chain canvas brings its own clipping — its wrapper is
    // absolute inset-0 overflow-hidden — so nothing else relied on this.
    <section id="hero" className="hero-shell relative flex min-h-screen items-center justify-center bg-[#f8f8f8]">
      {/* Wave backdrop on the left, dissolving into the page white on the right.
          First in the DOM (z auto) so it paints below the chain, which is z-0. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-1/2">
        <Dither
          colorNum={4}
          pixelSize={3}
          waveAmplitude={0.2}
          waveFrequency={3}
          waveSpeed={0.035}
          enableMouseInteraction={false}
        />
        <div
          className="absolute inset-0"
          style={{ background: "linear-gradient(to right, rgba(248, 248, 248, 0) 30%, #F8F8F8 100%)" }}
        />
      </div>
      <ChainlinkBackground onPull={handleChainPull} />
      {/* Same edge fades as the clay room: the section's own paper colour, opaque
          at the top and bottom edges and dissolved in the middle. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-48"
        style={{ background: "linear-gradient(to bottom, #F8F8F8 0%, rgba(248, 248, 248, 0) 100%)" }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-48"
        style={{ background: "linear-gradient(to top, #F8F8F8 0%, rgba(248, 248, 248, 0) 100%)" }}
      />
      <div className="hero-layout relative z-10">
        <TextScrambler
          ref={scramblerRef}
          className="hero-main-text"
          text={'Build links and rank\non autopilot.'}
        />
        <div className="flex flex-col items-center gap-8">
          <FindCustomersTools />
          <p className="max-w-md text-center text-lg font-medium leading-relaxed text-[#1A1A19]/60">
            Enter your website and we'll make your website rank in no time.
          </p>
        </div>
      </div>
    </section>
  )
}
