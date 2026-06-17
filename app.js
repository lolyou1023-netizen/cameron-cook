import 'dotenv/config';
import express from 'express';
import {
  InteractionType,
  InteractionResponseType,
  verifyKeyMiddleware,
} from 'discord-interactions';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.raw({ type: 'application/json' }));

// ================== CONFIGURATION ==================
const TICKET_CATEGORY_ID = '1516471587321417881'; // ← CHANGE THIS
const TRANSCRIPT_CHANNEL_ID = '1516301434293981236'; // ← Change to your dedicated transcript/log channel ID
const LOG_CHANNEL_ID = '1516301434293981236'; // ← CHANGE THIS
const STAFF_ROLE_ID = '1516301206094483557'; // ← CHANGE THIS
const BOT_USER_ID = process.env.APP_ID || process.env.CLIENT_ID; // ← Make sure APP_ID is set in .env
// ===================================================

// In-memory store for claimed tickets: Map<channelId, staffUserId>
const claimedTickets = new Map();

// In-memory store for user warnings: Map<userId, warningCount>
const userWarnings = new Map();

function getTicketChannelName(type, userId) {
  const normalized = type.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+/g, '-');
  return `ticket-${normalized}-${userId.slice(-4)}`.slice(0, 100);
}

async function createTicketChannel(guildId, userId, ticketType) {
  const channelName = getTicketChannelName(ticketType, userId);
  const response = await fetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: channelName,
      type: 0,
      parent_id: TICKET_CATEGORY_ID,
      permission_overwrites: [
        {
          id: guildId,
          type: 0,
          deny: '1024',
        },
        {
          id: userId,
          type: 1,
          allow: '3072',
        },
        {
          id: STAFF_ROLE_ID,
          type: 0,
          allow: '3072',
        },
        ...(BOT_USER_ID ? [{ id: BOT_USER_ID, type: 1, allow: '3072' }] : []),
      ],
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Failed to create ticket channel: ${response.status} ${body}`);
  }

  return response.json();
}

function isStaff(member) {
  return Array.isArray(member?.roles) && member.roles.includes(STAFF_ROLE_ID);
}

async function sendTicketWelcomeMessage(channelId, ticketType, userId, claimedBy = null) {
  const buttons = claimedBy
    ? [
        { type: 2, style: 1, label: 'Unclaim Ticket', custom_id: 'ticket_unclaim' },
        { type: 2, style: 4, label: 'Close Ticket', custom_id: 'ticket_close' },
      ]
    : [
        { type: 2, style: 2, label: 'Claim Ticket', custom_id: 'ticket_claim' },
        { type: 2, style: 4, label: 'Close Ticket', custom_id: 'ticket_close' },
      ];

  const claimStatus = claimedBy ? `\n🟢 **Claimed by:** <@${claimedBy}>` : '';

  const response = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      content: `🎫 Ticket created by <@${userId}> for **${ticketType}**.${claimStatus}`,
      components: [{
        type: 1,
        components: buttons,
      }],
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Failed to send welcome message: ${response.status} ${body}`);
  }

  return response.json();
}

async function postLogMessage(content) {
  await fetch(`https://discord.com/api/v10/channels/${LOG_CHANNEL_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ content }),
  });
}

async function updateWelcomeMessageButtons(channelId, claimedBy = null) {
  // Fetch all messages in the channel and find the first one (the welcome message)
  const response = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages?limit=1`, {
    method: 'GET',
    headers: {
      Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
    },
  });

  if (!response.ok) return;

  const messages = await response.json();
  if (!Array.isArray(messages) || messages.length === 0) return;

  const welcomeMessage = messages[0];
  const buttons = claimedBy
    ? [
        { type: 2, style: 1, label: 'Unclaim Ticket', custom_id: 'ticket_unclaim' },
        { type: 2, style: 4, label: 'Close Ticket', custom_id: 'ticket_close' },
      ]
    : [
        { type: 2, style: 2, label: 'Claim Ticket', custom_id: 'ticket_claim' },
        { type: 2, style: 4, label: 'Close Ticket', custom_id: 'ticket_close' },
      ];

  const claimStatus = claimedBy ? `\n🟢 **Claimed by:** <@${claimedBy}>` : '';
  const contentPrefix = welcomeMessage.content.match(/🎫 Ticket created by <@(\d+)> for \*\*([^*]+)\*\*/)[0].split('**')[0];
  const ticketType = welcomeMessage.content.match(/for \*\*([^*]+)\*\*/)[1];
  const userId = welcomeMessage.content.match(/<@(\d+)>/)[1];

  await fetch(`https://discord.com/api/v10/channels/${channelId}/messages/${welcomeMessage.id}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      content: `🎫 Ticket created by <@${userId}> for **${ticketType}**.${claimStatus}`,
      components: [{
        type: 1,
        components: buttons,
      }],
    }),
  });
}

async function fetchAllChannelMessages(channelId) {
  const allMessages = [];
  let before;

  while (true) {
    const params = new URLSearchParams({ limit: '100' });
    if (before) params.set('before', before);

    const response = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages?${params.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
      },
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Failed to fetch channel messages: ${response.status} ${body}`);
    }

    const messages = await response.json();
    if (!Array.isArray(messages) || messages.length === 0) break;

    allMessages.push(...messages);
    if (messages.length < 100) break;
    before = messages[messages.length - 1].id;
  }

  return allMessages.reverse();
}

async function sendTranscriptFile(channelId, staffId) {
  const messages = await fetchAllChannelMessages(channelId);
  const transcriptLines = messages.map((message) => {
    const timestamp = new Date(message.timestamp).toISOString();
    const author = message.author ? `${message.author.username}#${message.author.discriminator}` : 'Unknown';
    const content = message.content || '';
    return `[${timestamp}] ${author}: ${content}`;
  });

  const transcriptText = `Ticket transcript for <#${channelId}>\nClosed by: <@${staffId}>\n\n${transcriptLines.join('\n')}`;
  const transcriptBlob = new Blob([transcriptText], { type: 'text/plain' });
  const formData = new FormData();
  formData.append('file', transcriptBlob, `ticket-${channelId}-transcript.txt`);
  formData.append('content', `📄 Transcript for closed ticket <#${channelId}>`);

  const response = await fetch(`https://discord.com/api/v10/channels/${TRANSCRIPT_CHANNEL_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
    },
    body: formData,
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Failed to upload transcript file: ${response.status} ${body}`);
  }
}

async function deleteChannelAfterDelay(channelId, staffId) {
  setTimeout(async () => {
    try {
      await sendTranscriptFile(channelId, staffId);
      const deleteResponse = await fetch(`https://discord.com/api/v10/channels/${channelId}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
        },
      });

      if (!deleteResponse.ok) {
        const deleteBody = await deleteResponse.text();
        throw new Error(`Failed to delete channel: ${deleteResponse.status} ${deleteBody}`);
      }

      // Clear from claimed tickets
      claimedTickets.delete(channelId);

      await postLogMessage(`🗑️ Ticket channel deleted after close in <#${channelId}> by <@${staffId}>.`);
    } catch (error) {
      console.error('Failed to delete closed ticket channel:', error);
      await postLogMessage(`⚠️ Failed to delete ticket channel <#${channelId}> after close: ${error.message}`);
    }
  }, 5000);
}

app.post('/interactions', verifyKeyMiddleware(process.env.PUBLIC_KEY), async function (req, res) {
  try {
    const { type, data, member, guild_id, channel_id } = req.body;

    // Handle Verification Pings
    if (type === InteractionType.PING) {
      return res.send({ type: InteractionResponseType.PONG });
    }

    // Handle Slash Commands
    if (type === InteractionType.APPLICATION_COMMAND) {
      const { name } = data;

      // Existing Test Command
      if (name === 'test') {
        return res.send({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: { content: 'hello world 🥞' },
        });
      }

      // Direct ticket command
      if (name === 'ticket') {
        const typeOption = data.options?.find((option) => option.name === 'type')?.value;
        const reason = data.options?.find((option) => option.name === 'reason')?.value || 'No details provided.';
        const typeMap = {
          general: 'General Inquiry',
          report: 'Report',
          application: 'Staff Application',
        };
        const ticketType = typeMap[typeOption];

        if (!ticketType) {
          return res.status(400).json({ error: 'Invalid ticket type' });
        }

        try {
          const userId = member.user.id;
          const ticketChannel = await createTicketChannel(guild_id, userId, ticketType);
          await sendTicketWelcomeMessage(ticketChannel.id, ticketType, userId);
          await postLogMessage(`🎫 New ticket created: **${ticketType}**\nUser: <@${userId}>\nReason: ${reason}\nChannel: <#${ticketChannel.id}>`);

          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `✅ Your ticket has been created: <#${ticketChannel.id}>`,
              flags: 64,
            },
          });
        } catch (error) {
          console.error('Ticket command failed:', error);
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: '⚠️ I was unable to create a ticket channel. Please contact a staff member.',
              flags: 64,
            },
          });
        }
      }

      // New Setup Panel Command
      if (name === 'setup-panel') {
        return res.send({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            embeds: [{
              title: 'Support Panel',
              description: 'Click the button below that matches your request:',
              color: 0x5865f2,
              fields: [
                { name: '📝 General Inquiry', value: 'General questions & help' },
                { name: '⚠️ Report', value: 'Report a user or issue' },
                { name: '👤 Staff Application', value: 'Apply to join the staff team' },
              ],
            }],
            components: [{
              type: 1,
              components: [
                { type: 2, style: 1, label: 'General Inquiry', custom_id: 'ticket_general', emoji: { name: '📝' } },
                { type: 2, style: 4, label: 'Report', custom_id: 'ticket_report', emoji: { name: '⚠️' } },
                { type: 2, style: 3, label: 'Staff Application', custom_id: 'ticket_application', emoji: { name: '👤' } },
              ],
            }],
          },
        });
      }

      // Ban Command
      if (name === 'ban') {
        if (!isStaff(member)) {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: '❌ You do not have permission to use this command.',
              flags: 64,
            },
          });
        }

        const targetUser = data.options?.find((option) => option.name === 'user')?.value;
        const reason = data.options?.find((option) => option.name === 'reason')?.value || 'No reason provided';
        const deleteMessageDays = data.options?.find((option) => option.name === 'delete_days')?.value || 0;

        // Send immediate response
        res.send({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content: `⏳ Banning <@${targetUser}>...`,
            flags: 64,
          },
        });

        // Perform ban operation asynchronously
        (async () => {
          try {
            const banResponse = await fetch(`https://discord.com/api/v10/guilds/${guild_id}/bans/${targetUser}`, {
              method: 'PUT',
              headers: {
                Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                delete_message_days: deleteMessageDays,
                reason: reason,
              }),
            });

            if (!banResponse.ok) {
              const body = await banResponse.text();
              throw new Error(`Failed to ban user: ${banResponse.status} ${body}`);
            }

            await postLogMessage(`🔨 **Ban**: <@${targetUser}> has been banned by <@${member.user.id}>\nReason: ${reason}`);
          } catch (error) {
            console.error('Ban command failed:', error);
            await postLogMessage(`⚠️ **Ban Failed**: Could not ban <@${targetUser}>. Error: ${error.message}`);
          }
        })();
      }

      // Warn Command
      if (name === 'warn') {
        if (!isStaff(member)) {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: '❌ You do not have permission to use this command.',
              flags: 64,
            },
          });
        }

        const targetUser = data.options?.find((option) => option.name === 'user')?.value;
        const reason = data.options?.find((option) => option.name === 'reason')?.value || 'No reason provided';

        const currentWarnings = userWarnings.get(targetUser) || 0;
        const newWarningCount = currentWarnings + 1;
        userWarnings.set(targetUser, newWarningCount);

        await postLogMessage(`⚠️ **Warn**: <@${targetUser}> has been warned by <@${member.user.id}>\nReason: ${reason}\nTotal warnings: ${newWarningCount}`);

        if (newWarningCount >= 3) {
          // Send warning response immediately before auto-ban
          res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `⚠️ <@${targetUser}> has received their 3rd warning and has been **automatically banned**.`,
              flags: 64,
            },
          });

          // Perform auto-ban asynchronously
          (async () => {
            try {
              const banResponse = await fetch(`https://discord.com/api/v10/guilds/${guild_id}/bans/${targetUser}`, {
                method: 'PUT',
                headers: {
                  Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  delete_message_days: 0,
                  reason: `Auto-ban: Reached 3 warnings (Last reason: ${reason})`,
                }),
              });

              if (!banResponse.ok) {
                const banBody = await banResponse.text();
                throw new Error(`Ban API returned ${banResponse.status}: ${banBody}`);
              }

              userWarnings.delete(targetUser);
              await postLogMessage(`🔨 **Auto-Ban**: <@${targetUser}> has been automatically banned after reaching 3 warnings.`);
            } catch (error) {
              console.error('Auto-ban failed:', error);
              await postLogMessage(`⚠️ **Auto-Ban Failed**: Could not ban <@${targetUser}> after 3 warnings. Error: ${error.message}`);
            }
          })();
        } else {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `⚠️ <@${targetUser}> has been warned.\n**Reason:** ${reason}\n**Total warnings:** ${newWarningCount}`,
              flags: 64,
            },
          });
        }
      }

      // Timeout Command
      if (name === 'timeout') {
        if (!isStaff(member)) {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: '❌ You do not have permission to use this command.',
              flags: 64,
            },
          });
        }

        const targetUser = data.options?.find((option) => option.name === 'user')?.value;
        const durationMinutes = data.options?.find((option) => option.name === 'duration')?.value;
        const reason = data.options?.find((option) => option.name === 'reason')?.value || 'No reason provided';

        if (durationMinutes > 40320) {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: '❌ Maximum timeout duration is 40320 minutes (28 days).',
              flags: 64,
            },
          });
        }

        const timeoutUntil = new Date(Date.now() + durationMinutes * 60000).toISOString();

        try {
          const timeoutResponse = await fetch(`https://discord.com/api/v10/guilds/${guild_id}/members/${targetUser}`, {
            method: 'PATCH',
            headers: {
              Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              communication_disabled_until: timeoutUntil,
            }),
          });

          if (!timeoutResponse.ok) {
            const body = await timeoutResponse.text();
            throw new Error(`Failed to timeout user: ${timeoutResponse.status} ${body}`);
          }

          await postLogMessage(`⏱️ **Timeout**: <@${targetUser}> has been timed out by <@${member.user.id}> for ${durationMinutes} minutes\nReason: ${reason}`);

          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `⏱️ <@${targetUser}> has been timed out for ${durationMinutes} minutes.\n**Reason:** ${reason}`,
              flags: 64,
            },
          });
        } catch (error) {
          console.error('Timeout command failed:', error);
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `❌ Failed to timeout user: ${error.message}`,
              flags: 64,
            },
          });
        }
      }

      // Unwarn Command
      if (name === 'unwarn') {
        if (!isStaff(member)) {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: '❌ You do not have permission to use this command.',
              flags: 64,
            },
          });
        }

        const targetUser = data.options?.find((option) => option.name === 'user')?.value;
        const amount = data.options?.find((option) => option.name === 'amount')?.value;

        const currentWarnings = userWarnings.get(targetUser) || 0;

        if (currentWarnings === 0) {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `ℹ️ <@${targetUser}> has no warnings to remove.`,
              flags: 64,
            },
          });
        }

        let newWarningCount;
        if (amount === undefined || amount === null) {
          // Remove all warnings
          newWarningCount = 0;
          userWarnings.delete(targetUser);
          await postLogMessage(`✅ **Unwarn**: <@${targetUser}>'s warnings have been cleared by <@${member.user.id}>\nRemoved: ${currentWarnings} warning(s)`);
        } else {
          // Remove specific amount
          newWarningCount = Math.max(0, currentWarnings - amount);
          if (newWarningCount === 0) {
            userWarnings.delete(targetUser);
          } else {
            userWarnings.set(targetUser, newWarningCount);
          }
          await postLogMessage(`✅ **Unwarn**: <@${targetUser}> had ${amount} warning(s) removed by <@${member.user.id}>\nRemaining: ${newWarningCount}`);
        }

        return res.send({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content: `✅ <@${targetUser}>'s warnings have been updated.\n**Previous warnings:** ${currentWarnings}\n**Current warnings:** ${newWarningCount}`,
            flags: 64,
          },
        });
      }

      return res.status(400).json({ error: 'unknown command' });
    }

    // Handle Button Clicks
    if (type === InteractionType.MESSAGE_COMPONENT) {
      const { custom_id } = data;

      if (custom_id === 'ticket_claim') {
        if (!isStaff(member)) {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `⚠️ Only <@&${STAFF_ROLE_ID}> can claim tickets.`,
              flags: 64,
            },
          });
        }

        const staffId = member.user.id;

        // Check if already claimed
        if (claimedTickets.has(channel_id)) {
          const claimedBy = claimedTickets.get(channel_id);
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `⚠️ This ticket is already claimed by <@${claimedBy}>.`,
              flags: 64,
            },
          });
        }

        // Claim the ticket
        claimedTickets.set(channel_id, staffId);
        await updateWelcomeMessageButtons(channel_id, staffId);

        await fetch(`https://discord.com/api/v10/channels/${channel_id}/messages`, {
          method: 'POST',
          headers: {
            Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ content: `🟢 Ticket claimed by <@${staffId}>.` }),
        });

        await postLogMessage(`🟢 Ticket claimed in <#${channel_id}> by <@${staffId}>.`);
        return res.send({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content: '✅ You claimed this ticket.',
            flags: 64,
          },
        });
      }

      if (custom_id === 'ticket_unclaim') {
        if (!isStaff(member)) {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `⚠️ Only <@&${STAFF_ROLE_ID}> can unclaim tickets.`,
              flags: 64,
            },
          });
        }

        const staffId = member.user.id;
        const claimedBy = claimedTickets.get(channel_id);

        // Check if they're the one who claimed it
        if (claimedBy !== staffId) {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `⚠️ Only <@${claimedBy}> can unclaim this ticket.`,
              flags: 64,
            },
          });
        }

        // Unclaim the ticket
        claimedTickets.delete(channel_id);
        await updateWelcomeMessageButtons(channel_id, null);

        await fetch(`https://discord.com/api/v10/channels/${channel_id}/messages`, {
          method: 'POST',
          headers: {
            Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ content: `🔵 Ticket unclaimed by <@${staffId}>.` }),
        });

        await postLogMessage(`🔵 Ticket unclaimed in <#${channel_id}> by <@${staffId}>.`);
        return res.send({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content: '✅ You unclaimed this ticket.',
            flags: 64,
          },
        });
      }

      if (custom_id === 'ticket_close') {
        if (!isStaff(member)) {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: '⚠️ Only staff members can close tickets.',
              flags: 64,
            },
          });
        }

        const staffId = member.user.id;
        const claimedBy = claimedTickets.get(channel_id);

        // Check if ticket is claimed and only the claimant can close
        if (claimedBy && claimedBy !== staffId) {
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `⚠️ Only <@${claimedBy}> can close this ticket since they claimed it.`,
              flags: 64,
            },
          });
        }

        await fetch(`https://discord.com/api/v10/channels/${channel_id}/messages`, {
          method: 'POST',
          headers: {
            Authorization: `Bot ${process.env.DISCORD_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ content: `🔒 Ticket closed by <@${staffId}>. This ticket will disappear in 5 seconds.` }),
        });

        await postLogMessage(`🔒 Ticket closed in <#${channel_id}> by <@${staffId}>. Deleting in 5 seconds.`);
        deleteChannelAfterDelay(channel_id, staffId);

        return res.send({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content: '✅ Ticket will disappear shortly. A transcript has been saved.',
            flags: 64,
          },
        });
      }

      if (['ticket_general', 'ticket_report', 'ticket_application'].includes(custom_id)) {
        const typeMap = {
          ticket_general: 'General Inquiry',
          ticket_report: 'Report',
          ticket_application: 'Staff Application',
        };

        return res.send({
          type: InteractionResponseType.MODAL,
          data: {
            custom_id: `modal_${custom_id}`,
            title: `${typeMap[custom_id]} Ticket`,
            components: [{
              type: 1,
              components: [{
                type: 4,
                custom_id: 'reason',
                label: 'Reason / Details',
                style: 2,
                required: true,
                max_length: 1000,
              }],
            }],
          },
        });
      }
    }

    // Handle Modal Submissions
    if (type === InteractionType.MODAL_SUBMIT) {
      const modalId = data.custom_id;
      const ticketMap = {
        modal_ticket_general: 'General Inquiry',
        modal_ticket_report: 'Report',
        modal_ticket_application: 'Staff Application',
      };

      if (ticketMap[modalId]) {
        const ticketType = ticketMap[modalId];
        const userId = member.user.id;
        const reason = data.components[0].components[0].value || 'No details provided.';

        try {
          const ticketChannel = await createTicketChannel(guild_id, userId, ticketType);
          await sendTicketWelcomeMessage(ticketChannel.id, ticketType, userId);
          await postLogMessage(`🎫 New ticket created: **${ticketType}**\nUser: <@${userId}>\nReason: ${reason}\nChannel: <#${ticketChannel.id}>`);

          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: `✅ Your ticket has been created: <#${ticketChannel.id}>`,
              flags: 64,
            },
          });
        } catch (error) {
          console.error('Ticket creation failed:', error);
          return res.send({
            type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
            data: {
              content: '⚠️ I was unable to create a ticket channel. Please contact a staff member.',
              flags: 64,
            },
          });
        }
      }
    }

    return res.status(400).json({ error: 'unknown interaction type' });
  } catch (error) {
    console.error('Interaction handler error:', error);
    if (!res.headersSent) {
      return res.status(500).json({ error: 'Internal server error' });
    }
  }
});

app.get('/health', (_req, res) => {
  res.send('ok');
});

app.listen(PORT, () => {
  console.log('Listening on port', PORT);
});