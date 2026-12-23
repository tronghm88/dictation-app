import { parseSourceUrl } from '../../src/playlist-imports/source-url';

/** Spec 006 T037: accepted links and the canonical source (research R8). */
describe('parseSourceUrl', () => {
  const PL = 'PLabcdefghijKLMNOP_-12';
  const UC = 'UC' + 'a'.repeat(22);

  it.each([
    [`https://www.youtube.com/playlist?list=${PL}`, 'playlist', PL, `https://www.youtube.com/playlist?list=${PL}`],
    [`https://youtube.com/playlist?list=${PL}&si=abc`, 'playlist', PL, `https://www.youtube.com/playlist?list=${PL}`],
    [`https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=${PL}&index=3`, 'playlist', PL, `https://www.youtube.com/playlist?list=${PL}`],
    ['https://www.youtube.com/@example', 'channel', '@example', 'https://www.youtube.com/@example/videos'],
    ['https://www.youtube.com/@Some.Name-1/videos', 'channel', '@Some.Name-1', 'https://www.youtube.com/@Some.Name-1/videos'],
    ['https://www.youtube.com/@example/featured', 'channel', '@example', 'https://www.youtube.com/@example/videos'],
    [`https://www.youtube.com/channel/${UC}`, 'channel', `channel/${UC}`, `https://www.youtube.com/channel/${UC}/videos`],
    [`https://www.youtube.com/channel/${UC}/streams`, 'channel', `channel/${UC}`, `https://www.youtube.com/channel/${UC}/videos`],
    ['https://www.youtube.com/c/SomeName', 'channel', 'c/SomeName', 'https://www.youtube.com/c/SomeName/videos'],
    ['https://www.youtube.com/user/old.name', 'channel', 'user/old.name', 'https://www.youtube.com/user/old.name/videos'],
    ['  www.youtube.com/@example  ', 'channel', '@example', 'https://www.youtube.com/@example/videos'],
  ])('%s → %s %s', (input, kind, id, url) => {
    expect(parseSourceUrl(input)).toEqual({ kind, id, url });
  });

  it.each([
    ['https://youtu.be/dQw4w9WgXcQ'],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ'],
    ['http://www.youtube.com/@example'],
    ['https://music.youtube.com/playlist?list=PLabcdefghij'],
    ['https://evil.example.com/playlist?list=PLabcdefghij'],
    ['https://www.youtube.com.evil.com/@example'],
    ['https://www.youtube.com/playlist?list=RDdQw4w9WgXcQ'],
    ['https://www.youtube.com/playlist?list=WL'],
    ['https://www.youtube.com/playlist?list=LL'],
    ['https://www.youtube.com/playlist?list=short'],
    ['https://www.youtube.com/playlist?list=bad$chars0000'],
    ['https://www.youtube.com/@ab'],
    ['https://www.youtube.com/channel/notachannelid'],
    ['https://user:pass@www.youtube.com/@example'],
    ['https://www.youtube.com/'],
    ['not a url'],
    [''],
  ])('refuses %s', (input) => {
    expect(parseSourceUrl(input)).toBeNull();
  });
});
