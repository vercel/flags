// The virtual module of the plugin flags(): the modules for the manifest
declare module 'virtual:flags-sdk/modules' {
  const modules: readonly {
    readonly id: string;
    load(): Promise<Record<string, unknown>>;
  }[];
  export default modules;
}
