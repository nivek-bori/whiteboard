# Continuous arrow attachments — December 30, 2026

## Acceptance

- Moving a connected one-line text box around another must move both endpoint positions continuously, including all four side transitions and a complete clockwise or counterclockwise rotation.
- Recomputing a route, retaining it during dragging, reversing an arrow, and drawing a free preview must agree on attachment positions for the same layout.
- Preserve inward-only movement relative to the current center-line intersection, strict endpoint incidence above 40°, and obstacle/head clearance.
- Straight lines remain preferred at the continuous attachment positions. When their angles require it, use a straight middle with soft endpoint bends. Position continuity takes precedence over changing sides to find an alternative straight line.
- A continuous path along a rectangular boundary necessarily passes through corners when it changes sides. The former snap to an inset or midpoint is superseded.

## Geometry

Intersect the center-to-center ray with the rectangle boundary. On its exit side, express the tangential offset as `u` in `[-1, 1]`. Use:

`f(u) = u * (1 - 0.65 * (1 - u²)²)`.

The mapping is monotone, stays between the natural point and the midpoint, and agrees at adjacent corners. Its derivative is 1 at the corners rather than accelerating there. No previous-frame interpolation, stored attachment state, or delayed animation is needed.

Use the resulting endpoints throughout direct and detour routing. Keep the old bounded alternative-port search only as a safety fallback if these endpoints cannot produce validated geometry in an obstructed layout; it is not a mathematical guarantee of finding every possible route.

Short connections use joined quadratic curves when there is no room for a rounded polyline and a full final straight run. A curve's control polygon wholly outside an endpoint's supporting halfplane proves that the curve stays outside that endpoint. This avoids falsely rejecting its boundary point because of chord-approximation error. Unrelated obstacles retain the full error allowance and selection-halo clearance. Both short quadratics share the same endpoint clipping region as a single short curve.

An arrowhead that would hit either connected box shrinks to the largest safe size via bounded bisection. An unrelated obstacle still requires rerouting; it does not shrink the head. Every returned head and shaft is checked against the scene.

## Verification

- Full 0.1° orbits: both directions, start/end roles, cached versus fresh routes, free previews, radii 185–500, zoom 10%–300%, and shaft/head interior clearance.
- Fine perturbations across all four corners for horizontal and vertical thin boxes, at 10%, 100%, and 500% zoom.
- Packaged Electron test drags a one-line box through 720 positions, verifies that the box actually reaches each requested position, and checks both opposing arrows.
- Existing routing, geometry, AI-protection, preview, selection, and obstacle integration tests remain part of acceptance; previous assertions requiring discontinuous midpoint/corner snaps are replaced by the continuity requirement.

Before this change the 200×32 / 160×32 orbit reproduced an 80.60-world-unit endpoint jump at a 0.1° step. The same orbit and the close-range matrix now have a maximum 1.26-world-unit step, with no missing routes. Large pointer movements or a newly blocking object can still require a different route; no animation masks those geometry changes.

## Recorded result

- Passed: TypeScript checking; 77 focused unit tests; all five packaged routing scenarios, including the 720-position drag after configuring the fixture to keep the orbit in view and bypass box snapping.
- Passed: independent close-range review, 16 radius/zoom combinations and seven further aspect-ratio orbits (including 1000×32 labels), with no missing routes or alternate-port fallback in those unobstructed cases.
- Visually inspected: packaged drag screenshots at side-transition and diagonal positions. [Example](acceptance/continuous-arrow-attachments.png).
- Scope limitation: arbitrary dense obstacles may force the bounded alternative-port fallback. The full application suite was not rerun; routing, rendering, preview/selection, and AI-protection boundaries were the checks for this change.
