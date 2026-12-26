import http from "node:http";

/**
 * One raw `GET` with `node:http`: no browser, no cookie jar, no cache, no path
 * normalisation. Used where a spec must see exactly what the server answers.
 */
export function rawGet(
  baseURL: string,
  path: string,
  cookie?: string,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  const { hostname, port } = new URL(baseURL);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: hostname, port, path, headers: cookie ? { cookie } : {} },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}
