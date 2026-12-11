import { parseYoutubeId } from '../../src/videos/youtube-id';

// T033 (US1, F-01): YouTube links the learner may paste from web or phone.
const ID = 'dQw4w9WgXcQ';

describe('parseYoutubeId', () => {
  it.each([
    ['watch', `https://www.youtube.com/watch?v=${ID}`],
    ['watch without www', `https://youtube.com/watch?v=${ID}`],
    ['watch on mobile site', `https://m.youtube.com/watch?v=${ID}&feature=share`],
    ['watch on music site', `https://music.youtube.com/watch?v=${ID}`],
    ['watch with v not first', `https://www.youtube.com/watch?feature=youtu.be&v=${ID}&t=42s`],
    ['watch over http', `http://www.youtube.com/watch?v=${ID}`],
    ['watch without scheme', `www.youtube.com/watch?v=${ID}`],
    ['youtu.be', `https://youtu.be/${ID}`],
    ['youtu.be with share params', `https://youtu.be/${ID}?si=AbCdEf123&t=10`],
    ['shorts', `https://www.youtube.com/shorts/${ID}`],
    ['shorts with trailing slash and params', `https://youtube.com/shorts/${ID}/?feature=share`],
    ['embed', `https://www.youtube.com/embed/${ID}`],
    ['embed (privacy-enhanced)', `https://www.youtube-nocookie.com/embed/${ID}?start=5`],
    ['live', `https://www.youtube.com/live/${ID}`],
    ['surrounding spaces', `  https://youtu.be/${ID}  `],
    ['upper-case host', `https://WWW.YOUTUBE.COM/watch?v=${ID}`],
  ])('accepts %s', (_name, url) => {
    expect(parseYoutubeId(url)).toBe(ID);
  });

  it('keeps "-" and "_" in the id', () => {
    expect(parseYoutubeId('https://youtu.be/a-b_C1d2E3f')).toBe('a-b_C1d2E3f');
  });

  it.each([
    ['empty', ''],
    ['not a URL', 'hello world'],
    ['bare id (a link is required)', ID],
    ['other host', `https://vimeo.com/watch?v=${ID}`],
    ['look-alike host', `https://youtube.com.evil.example/watch?v=${ID}`],
    ['host suffix trick', `https://notyoutube.com/watch?v=${ID}`],
    ['id too short', 'https://youtu.be/abc'],
    ['id too long', `https://www.youtube.com/watch?v=${ID}X`],
    ['id with bad characters', 'https://youtu.be/dQw4w9WgX!Q'],
    ['watch without v', 'https://www.youtube.com/watch?list=PL123'],
    ['channel page', 'https://www.youtube.com/@somechannel'],
    ['playlist only', 'https://www.youtube.com/playlist?list=PL1234567890'],
    ['javascript scheme', `javascript:alert('https://youtu.be/${ID}')`],
    ['ftp scheme', `ftp://youtu.be/${ID}`],
    ['shorts without id', 'https://www.youtube.com/shorts/'],
    ['embed with extra path', `https://www.youtube.com/embed/${ID}/extra`],
  ])('rejects %s', (_name, url) => {
    expect(parseYoutubeId(url)).toBeNull();
  });
});
