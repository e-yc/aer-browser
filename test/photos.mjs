// A stand-in for where the photographs behind a new tab come from: it answers
// as Lorem Picsum does, by the number and the size in the address, with one of
// two small photographs, and keeps what it was asked. No test goes out to the
// network for one.
import http from "node:http";

/** Two photographs, 32 by 20: one dark all over, one pale. */
export const DARK = Buffer.from("/9j/4AAQSkZJRgABAQAASABIAAD/4QCARXhpZgAATU0AKgAAAAgABAEaAAUAAAABAAAAPgEbAAUAAAABAAAARgEoAAMAAAABAAIAAIdpAAQAAAABAAAATgAAAAAAAABIAAAAAQAAAEgAAAABAAOgAQADAAAAAQABAACgAgAEAAAAAQAAACCgAwAEAAAAAQAAABQAAAAA/+0AOFBob3Rvc2hvcCAzLjAAOEJJTQQEAAAAAAAAOEJJTQQlAAAAAAAQ1B2M2Y8AsgTpgAmY7PhCfv/AABEIABQAIAMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/xAAfAQADAQEBAQEBAQEBAAAAAAAAAQIDBAUGBwgJCgv/xAC1EQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2wBDAAQEBAQEBAYEBAYJBgYGCQwJCQkJDA8MDAwMDA8SDw8PDw8PEhISEhISEhIVFRUVFRUZGRkZGRwcHBwcHBwcHBz/2wBDAQQFBQcHBwwHBwwdFBAUHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR3/3QAEAAL/2gAMAwEAAhEDEQA/APkWiiivSPPCiiigD//Q+RaKKK9I88KKKKAP/9k=", "base64");
export const PALE = Buffer.from("/9j/4AAQSkZJRgABAQAASABIAAD/4QCARXhpZgAATU0AKgAAAAgABAEaAAUAAAABAAAAPgEbAAUAAAABAAAARgEoAAMAAAABAAIAAIdpAAQAAAABAAAATgAAAAAAAABIAAAAAQAAAEgAAAABAAOgAQADAAAAAQABAACgAgAEAAAAAQAAACCgAwAEAAAAAQAAABQAAAAA/+0AOFBob3Rvc2hvcCAzLjAAOEJJTQQEAAAAAAAAOEJJTQQlAAAAAAAQ1B2M2Y8AsgTpgAmY7PhCfv/AABEIABQAIAMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/xAAfAQADAQEBAQEBAQEBAAAAAAAAAQIDBAUGBwgJCgv/xAC1EQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2wBDAAQEBAQEBAYEBAYJBgYGCQwJCQkJDA8MDAwMDA8SDw8PDw8PEhISEhISEhIVFRUVFRUZGRkZGRwcHBwcHBwcHBz/2wBDAQQFBQcHBwwHBwwdFBAUHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR3/3QAEAAL/2gAMAwEAAhEDEQA/APtCiiiuM2CiiigD/9D7QooorjNgooooA//Z", "base64");

/**
 * Starts it. `from` is what AER_PHOTOS is to say; `asked` is every request so
 * far, with its headers; `how` says what to answer with from now on: "well",
 * "badly" (an error), "strangely" (a page in place of a photograph) or "later"
 * (no answer until `release` is called, and then a good one). A photograph
 * with an even number is the dark one.
 */
export async function startPhotos() {
  const asked = [];
  const waiting = new Set();
  const photos = { asked, how: "well", from: "", close: () => {}, release: () => {} };
  const server = http.createServer((request, answer) => {
    const [, id, width, height] = /^\/id\/(\d+)\/(\d+)\/(\d+)\.jpg$/.exec(request.url ?? "") ?? [];
    asked.push({ url: request.url, id, width: Number(width), height: Number(height), headers: request.headers });
    if (!id || photos.how === "badly") return void answer.writeHead(id ? 503 : 404).end("no");
    if (photos.how === "strangely") return void answer.writeHead(200, { "content-type": "text/html" }).end("<h1>Come back later</h1>");
    const well = () => answer.writeHead(200, { "content-type": "image/jpeg" }).end(Number(id) % 2 ? PALE : DARK);
    if (photos.how === "later") waiting.add(well);
    else well();
  });
  photos.release = () => {
    photos.how = "well";
    for (const well of waiting) well();
    waiting.clear();
  };
  await new Promise(up => server.listen(0, "127.0.0.1", up));
  photos.from = `http://127.0.0.1:${server.address().port}/id/{id}/{width}/{height}.jpg`;
  photos.close = () => {
    server.closeAllConnections();
    server.close();
  };
  return photos;
}
