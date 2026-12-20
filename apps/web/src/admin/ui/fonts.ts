/**
 * Self-hosted admin fonts (MASTER.md §3; constitution 6.1.0: no third-party font CDN).
 * Imported only by the admin chunk. Only the Latin and Vietnamese subsets are bundled; the
 * browser downloads a file only when the page uses its characters (unicode-range).
 * Inter (variable) declares its subsets in one file, Vietnamese included.
 * Fira Code is used for numbers and times only, so Latin is enough.
 */
import '@fontsource-variable/inter/index.css';
import '@fontsource/be-vietnam-pro/latin-500.css';
import '@fontsource/be-vietnam-pro/latin-600.css';
import '@fontsource/be-vietnam-pro/latin-700.css';
import '@fontsource/be-vietnam-pro/vietnamese-500.css';
import '@fontsource/be-vietnam-pro/vietnamese-600.css';
import '@fontsource/be-vietnam-pro/vietnamese-700.css';
import '@fontsource/fira-code/latin-400.css';
import '@fontsource/fira-code/latin-500.css';
