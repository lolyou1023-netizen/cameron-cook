import 'dotenv/config';
import { REST, Routes } from 'discord.js';

const commands = [
  {
    name: 'test',
    description: 'Basic verification test command',
  },
  {
    name: 'setup-panel',
    description: 'Post the ticket creation button panel',
  },
  {
    name: 'ticket',
    description: 'Open a support ticket',
    options: [
      {
        type: 3,
        name: 'type',
        description: 'Choose a ticket type',
        required: true,
        choices: [
          { name: 'General Inquiry', value: 'general' },
          { name: 'Report', value: 'report' },
          { name: 'Staff Application', value: 'application' },
        ],
      },
      {
        type: 3,
        name: 'reason',
        description: 'Describe your request',
        required: true,
      },
    ],
  },
  {
    name: 'ban',
    description: 'Ban a user from the server',
    options: [
      {
        type: 9,
        name: 'user',
        description: 'The user to ban',
        required: true,
      },
      {
        type: 3,
        name: 'reason',
        description: 'Reason for the ban',
        required: false,
      },
      {
        type: 4,
        name: 'delete_days',
        description: 'Number of days of messages to delete (0-7)',
        required: false,
      },
    ],
  },
  {
    name: 'warn',
    description: 'Warn a user',
    options: [
      {
        type: 9,
        name: 'user',
        description: 'The user to warn',
        required: true,
      },
      {
        type: 3,
        name: 'reason',
        description: 'Reason for the warning',
        required: false,
      },
    ],
  },
  {
    name: 'timeout',
    description: 'Timeout a user (mute for a period)',
    options: [
      {
        type: 9,
        name: 'user',
        description: 'The user to timeout',
        required: true,
      },
      {
        type: 4,
        name: 'duration',
        description: 'Duration in minutes (max 40320)',
        required: true,
      },
      {
        type: 3,
        name: 'reason',
        description: 'Reason for the timeout',
        required: false,
      },
    ],
  },
  {
    name: 'unwarn',
    description: 'Remove warnings from a user',
    options: [
      {
        type: 9,
        name: 'user',
        description: 'The user to remove warnings from',
        required: true,
      },
      {
        type: 4,
        name: 'amount',
        description: 'Number of warnings to remove (leave blank to remove all)',
        required: false,
      },
    ],
  },
];

if (!process.env.DISCORD_TOKEN || !process.env.APP_ID) {
  console.error('❌ CRITICAL ERROR: You must fill out your .env file details first!');
  process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
const commandRoute = process.env.GUILD_ID
  ? Routes.applicationGuildCommands(process.env.APP_ID, process.env.GUILD_ID)
  : Routes.applicationCommands(process.env.APP_ID);

(async () => {
  try {
    console.log('STEP 1: Installing application commands...');
    console.log(`Registering commands to ${process.env.GUILD_ID ? `guild ${process.env.GUILD_ID}` : 'global'} scope`);
    await rest.put(commandRoute, { body: commands });
    console.log('✅ STEP 2: Successfully installed application commands.');
    if (!process.env.GUILD_ID) {
      console.log('⚠️ Global commands can take up to an hour to appear. Use GUILD_ID in .env for immediate registration.');
    }
  } catch (error) {
    console.error('❌ DISCORD API ERROR:', error);
  }
})();