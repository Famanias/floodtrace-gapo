export class AssetFormatError extends Error {
  constructor(message: string) { super(message); this.name = 'AssetFormatError'; }
}
