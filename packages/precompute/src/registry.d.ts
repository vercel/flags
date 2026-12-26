declare module '@flags-sdk/precompute-data' {
  export const catalog: import('./catalog').Catalog;
  export const routes: import('./catalog').Routes;
}
declare module '@flags-sdk/precompute-resolvers' {
  export const resolvers: Record<
    string,
    () => Promise<{ default: import('./catalog').Resolver }>
  >;
}
