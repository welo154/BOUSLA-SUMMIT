import localFont from "next/font/local";

/** Official Bousla fonts, self-hosted (supplied files in src/assets/fonts). */
export const oswald = localFont({
  src: "../assets/fonts/Oswald-Variable.ttf",
  variable: "--font-oswald",
  weight: "200 700",
  display: "swap",
  fallback: ["Arial Narrow", "Arial", "sans-serif"],
});

export const banzeen = localFont({
  src: "../assets/fonts/KoBanzeen-Normal.otf",
  variable: "--font-banzeen",
  weight: "400",
  display: "swap",
  fallback: ["Tahoma", "sans-serif"],
});
