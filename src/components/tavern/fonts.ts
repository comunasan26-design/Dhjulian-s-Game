import { Abril_Fatface, Alegreya, Cinzel, Grenze_Gotisch, IM_Fell_English, Playfair_Display_SC, UnifrakturMaguntia } from "next/font/google";

// Fontes do lobby (taverna). Ficam hospedadas junto com o jogo; cada uma vira uma variável CSS usada em tavern.css
// e nos desenhos SVG (style="font-family: var(--tv-...)").
const cinzel = Cinzel({ subsets: ["latin"], weight: ["600", "700", "800", "900"], variable: "--tv-cinzel", display: "swap" });
const alegreya = Alegreya({ subsets: ["latin"], weight: ["400", "500", "700"], style: ["normal", "italic"], variable: "--tv-alegreya", display: "swap" });
const fell = IM_Fell_English({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--tv-fell", display: "swap" });
const fraktur = UnifrakturMaguntia({ subsets: ["latin"], weight: "400", variable: "--tv-fraktur", display: "swap" });
const grenze = Grenze_Gotisch({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--tv-grenze", display: "swap" });
const abril = Abril_Fatface({ subsets: ["latin"], weight: "400", variable: "--tv-abril", display: "swap" });
const playfairSc = Playfair_Display_SC({ subsets: ["latin"], weight: ["700", "900"], variable: "--tv-playfair", display: "swap" });

export const tavernFonts = [cinzel, alegreya, fell, fraktur, grenze, abril, playfairSc].map((f) => f.variable).join(" ");
