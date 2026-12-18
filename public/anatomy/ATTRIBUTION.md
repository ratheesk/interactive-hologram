# Anatomy model

`anatomy.glb` is derived from **BodyParts3D**, © The Database Center for Life
Science, licensed under the Creative Commons Attribution 4.0 International
license (CC BY 4.0): https://dbarchive.biosciencedbc.jp/en/bodyparts3d/

Changes: selected organs (skin, skeletal system, brain, heart, lungs, trachea,
oesophagus, liver, gallbladder, stomach, pancreas, small and large intestine,
kidneys, urinary bladder) merged per organ, converted to metres / y-up, and
simplified for real-time display (`scripts/build-anatomy.mjs`). Each lung
also gets an approximate outer shell (convex hull of its airway and vessel
branches), and the skin's external genital region is smoothed over
(mannequin-like) for use with school students.
