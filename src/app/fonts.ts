import localFont from "next/font/local";

/** Official Bousla fonts, self-hosted (supplied files in src/assets/fonts, converted to WOFF2). */
export const oswald = localFont({
  src: "../assets/fonts/Oswald-Variable.woff2",
  variable: "--font-oswald",
  weight: "200 700",
  display: "swap",
  fallback: ["Arial Narrow", "Arial", "sans-serif"],
});

export const banzeen = localFont({
  src: "../assets/fonts/KoBanzeen-Normal.woff2",
  variable: "--font-banzeen",
  weight: "400",
  display: "swap",
  fallback: ["Tahoma", "sans-serif"],
});
