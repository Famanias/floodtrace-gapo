/** Fetches a file from public/data by its path there, such as "terrain/sea.u8". */
export function fetchData(path: string): Promise<Response> {
  return fetch(`/data/${path}`);
}
