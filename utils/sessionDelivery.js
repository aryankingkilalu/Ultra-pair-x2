'use strict';

/**
 * Resolve the linked account's preferred WhatsApp destination.
 * Baileys 7 stores the account's LID mapping separately from its PN JID.
 * Prefer the PN JID first if LID delivery fails or vice versa — try all valid self destinations.
 */
async function getSelfRecipients(sock, fallbackPhone = '') {
  const recipients = [];
  const add = (jid) => {
    if (typeof jid !== 'string' || !jid.trim()) return;
    const value = jid.trim().replace(/^\+/, '');
    if (!value.includes('@')) return;
    const at = value.lastIndexOf('@');
    const user = value.slice(0, at).replace(/:\d+$/, '');
    const server = value.slice(at + 1);
    if (!user || !server) return;
    const normalized = `${user}@${server}`;
    if (!recipients.includes(normalized)) recipients.push(normalized);
  };

  // Baileys 7 may expose the account's LID directly on the authenticated user.
  add(sock?.user?.lid);

  const rawSelf = String(sock?.user?.id || '');
  add(rawSelf);

  const pn = String(fallbackPhone || rawSelf.split('@')[0].split(':')[0]).replace(/\D/g, '');
  if (pn) {
    const pnJid = `${pn}@s.whatsapp.net`;
    try {
      const mapping = sock?.signalRepository?.lidMapping;
      if (mapping && typeof mapping.getLIDForPN === 'function') {
        add(await mapping.getLIDForPN(pnJid));
      }
    } catch (error) {
      console.warn('[delivery] Could not resolve self LID mapping:', error.message);
    }
    add(pnJid);
  }

  return recipients;
}

async function sendSessionMessages(sock, sessionId, linksText, options = {}) {
  const recipients = await getSelfRecipients(sock, options.phone);
  if (!recipients.length) {
    throw new Error('No valid self JID or LID is available for session delivery');
  }

  const sessionText = sessionId;
  const channelPreview = {
    image: { url: 'https://files.cypherx.site/f/3sj35wktzb.jpg' },
    caption: linksText,
    contextInfo: {
      isForwarded: true,
      forwardingScore: 999,
      forwardedNewsletterMessageInfo: {
        newsletterJid: '120363421104812135@newsletter',
        newsletterName: 'ARYAN-X ULTRA',
        serverMessageId: -1
      }
    }
  };
  let deliveredTo = null;
  let lastError = null;

  // Try each recipient with waitForAck first, then without waitForAck as fallback
  for (const recipient of recipients) {
    try {
      await sock.sendMessage(recipient, { text: sessionText }, { waitForAck: true });
      deliveredTo = recipient;
      console.log(`[delivery] Session ID acknowledged by WhatsApp for ${recipient}`);
      break;
    } catch (error) {
      lastError = error;
      console.error(`[delivery] Session ID send (waitForAck) failed for ${recipient}:`, JSON.stringify({
        message: error.message,
        statusCode: error.output?.statusCode,
        payload: error.output?.payload,
        data: error.data
      }));
    }
  }

  // Fallback retry without waitForAck (avoids false timeouts on slow WA acks)
  if (!deliveredTo) {
    for (const recipient of recipients) {
      try {
        await sock.sendMessage(recipient, { text: sessionText });
        deliveredTo = recipient;
        console.log(`[delivery] Session ID sent (fallback without waitForAck) to ${recipient}`);
        break;
      } catch (error) {
        lastError = error;
        console.error(`[delivery] Session ID fallback send failed for ${recipient}:`, error.message);
      }
    }
  }

  if (!deliveredTo) {
    const error = new Error(`Session ID delivery failed for all destinations: ${recipients.join(', ')}`);
    error.cause = lastError;
    error.recipients = recipients;
    throw error;
  }

  // Send the image and all project links together as one captioned image message.
  // If the external image fails to load, fall back to plain text so links still arrive.
  await new Promise(resolve => setTimeout(resolve, 900));
  try {
    await sock.sendMessage(deliveredTo, channelPreview, { waitForAck: true });
    console.log(`[delivery] Links image message acknowledged by WhatsApp for ${deliveredTo}`);
  } catch (error) {
    console.warn(`[delivery] Links image failed (${error.message}), retrying as plain text...`);
    try {
      await sock.sendMessage(deliveredTo, { text: linksText });
      console.log(`[delivery] Links plain text message sent to ${deliveredTo}`);
    } catch (textErr) {
      error.sessionDelivered = true;
      error.deliveredTo = deliveredTo;
      throw error;
    }
  }
  return { deliveredTo, recipients };
}

module.exports = { getSelfRecipients, sendSessionMessages };
