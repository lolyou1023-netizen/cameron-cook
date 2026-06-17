import 'dotenv/config';
import { REST, Routes } from 'discord.js';

console.log('STEP 1: Script started');
console.log('Using Token:', process.env.DISCORD_TOKEN ? 'FOUND (Hidden)' : 'MISSING ❌');
console.log('Using Application ID:', process.env.APP_ID || 'MISSING ❌');

const commands = [
  {
    name: 'test',
    description: 'Basic verification test command',
  },
  {
    name: 'setup-panel',
    description: 'Post the ticket creation button panel',
  }
];

if (!process.env.DISCORD_TOKEN || !process.env.APP_ID) {
  console.log('❌ CRITICAL ERROR: You must fill out your .env file details first!');
  process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

(async () => {
  try {
    console.log('STEP 2: Attempting API deployment handshake...');

    await rest.put(
      Routes.applicationCommands(process.env.APP_ID),
      { body: commands },
    );

    console.log('✅ STEP 3: Successfully reloaded application (/) commands.');
  } catch (error) {
    console.error('❌ DISCORD API ERROR:', error);
  }
})();