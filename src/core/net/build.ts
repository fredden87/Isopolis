/** Build id of this game code (a hash of the sources, set by vite.config.ts), for the version check. */
declare const __ISOPOLIS_BUILD__: string | undefined;

export const BUILD_ID: string = typeof __ISOPOLIS_BUILD__ === 'string' ? __ISOPOLIS_BUILD__ : 'dev';
