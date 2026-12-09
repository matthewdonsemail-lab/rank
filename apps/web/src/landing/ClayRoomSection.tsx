import { useCallback, useRef } from "react";
import { CLAY_ROOM_CAMERA, CLAY_ROOM_HORIZONTAL_FOV, ClayRoomScene } from "@/components/ui/ClayRoom";
import Dither from "@/components/ui/Dither";
import { SceneCanvas } from "@/components/ui/SceneCanvas";
import TextScrambler, { type TextScramblerHandle } from "@/components/ui/TextScrambler";

/**
 * Landing section: copy on the left, a scene on the right.
 *
 * The section owns the words and the layout only. The scene is a separate
 * component mounted into a `SceneCanvas`, so a different scene is a different
 * child here and nothing in the section changes.
 *
 * The column order is copy first in the DOM at every breakpoint, so the reading
 * order is the same whether the grid is stacked or side by side.
 */
export function ClayRoomSection() {
  const scramblerRef = useRef<TextScramblerHandle>(null);

  // Same logic as the hero: pulling the tether scrambles the headline in
  // reading order — the further it stretches, the more leading letters flip.
  // Letting go clears it.
  const handleTetherPull = useCallback((progress: number) => {
    if (progress <= 0) {
      scramblerRef.current?.clearScramble();
    } else {
      scramblerRef.current?.scrambleProgress(progress);
    }
  }, []);

  return (
    <section
      className="overflow-clip bg-paper px-6 py-20 lg:px-12"
      aria-label="A shortlist, not a list of links."
    >
      <div className="relative left-1/2 w-screen -translate-x-1/2">
        {/* Wave backdrop, dissolving into the page white. First in the DOM (z auto) so it
            paints below the scene, which comes after. Full-bleed on mobile — the copy
            stacks over the scene there, so a half-width band would cut across the text —
            and the room + copy still paint above it. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-full lg:w-1/2">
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
            style={{ background: "linear-gradient(to left, rgba(248, 248, 248, 0) 30%, #F8F8F8 100%)" }}
          />
        </div>
        <SceneCanvas
          label="A white clay room with a floating phone chained to a blue metal chain."
          className="h-[560px] w-full lg:h-[800px]"
          transparent
            cameraPosition={CLAY_ROOM_CAMERA}
            cameraTarget={[-3.48, 9.0]}
          horizontalFov={CLAY_ROOM_HORIZONTAL_FOV}
        >
          <ClayRoomScene onPull={handleTetherPull} />
        </SceneCanvas>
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
        <div className="pointer-events-none absolute inset-0">
          <div className="mx-auto grid h-full w-full max-w-[88rem] grid-cols-1 items-center gap-10 px-6 lg:grid-cols-2 lg:px-12">
            <div className="pointer-events-auto flex max-w-2xl flex-col justify-center">
              <TextScrambler
                ref={scramblerRef}
                className="clay-heading text-5xl font-bold leading-tight text-ink sm:text-6xl"
                text={"A shortlist, not\na list of links."}
              />
              <p className="mt-4 max-w-lg text-xl leading-relaxed text-[#1A1A19]/60">
                We read your pages, find the publications where they would genuinely be useful, and rank
                them by editorial fit. You get a room of prospects with the reasoning already in it, so
                you reach out knowing why each one fits.
              </p>
            </div>
            <div aria-hidden="true" />
          </div>
        </div>
      </div>
    </section>
  );
}
