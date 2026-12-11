# Wedding Kart: source reference

`game.js` is the live Critter Kart bundle with the wedding content patched in.
All wedding content is in one readable block, `wedding_pack.js` (identical to the
block between the `WEDDING PACK` markers in game.js). The base code only calls
these hooks:

| Base code spot | Hook |
| --- | --- |
| racer list `hr` | entries carry `wed:"bride"|"groom"|"maid"|"best"` |
| racer model builder `ud()` | `if(n.wed){...WB(n,e)}` swaps body + driver |
| thrown / dropped item meshes | `wedBouquet()` / `wedVeil()` |
| HUD item icons + labels | `ly=WED_ICONS`, `Md=WED_LABELS`, `WED_TRIPLE` |
| prize box texture | `wedGiftTex` |
| random racer name | `Ed(){return wedName(zh)}` |
| theme table `sd` | `sd.wedding=WED_THEME` (registered inside the pack) |
| Canyon track entry | `name:"Chapel Falls"`, `theme:"wedding"`, arch `kind:"bloom"` |
| terrain shaping | wedding uses canyon's rise (.42) and gorge slope (2.5), no terraces |
| arch builder `R_()` | `bloom` kind + `wedBloom(s)` flowers |
| start gantry | `Bt.wed&&wedArch(u,d)` |
| scenery `I_()` | `Bt.wed&&wedDecor(t,wq)` (chapel, waterfall cliffs, flowers) |
| portrait render | `e.background=new Ut(WED.portraitBg)` |

The racer models (`WB`) sit just after the pack in game.js.
Kept separate from Critter Kart: stats id `critter-kart-wedding`, storage keys
`weddingkart*`, service-worker cache `weddingkart-v3`.
