// Fausse messagerie pour les tests : reçoit les mails sur cet ordinateur et n'envoie rien.
import net from 'node:net';

export async function startSink(port) {
  const mails = [];
  const server = net.createServer((c) => {
    let buffer = '';
    let mail = null;
    const say = (s) => c.write(`${s}\r\n`);
    c.on('error', () => {});
    c.on('data', (d) => {
      buffer += d;
      for (;;) {
        if (mail?.reading) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          // « quoted-printable » : lignes recollées et accents rétablis
          const raw = buffer.slice(0, end).replace(/=\r\n/g, '');
          mails.push({ to: mail.to, raw: Buffer.from(raw.replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString() });
          buffer = buffer.slice(end + 5);
          mail = null;
          say('250 ok');
          continue;
        }
        const nl = buffer.indexOf('\r\n');
        if (nl < 0) return;
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        if (/^MAIL/i.test(line)) mail = {};
        if (/^RCPT/i.test(line)) mail.to = line.match(/<(.+?)>/)[1];
        if (/^DATA/i.test(line)) {
          mail.reading = true;
          say('354 ok');
        } else if (/^QUIT/i.test(line)) c.end('221 ok\r\n');
        else say('250 ok');
      }
    });
    say('220 essai');
  });
  await new Promise((resolve) => server.listen(port, resolve));
  return { mails, stop: () => server.close() };
}
