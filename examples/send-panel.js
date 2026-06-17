import dotenv from 'dotenv';
dotenv.config({ path: '../.env' });

// 1. CHOOSE WHERE THE PANEL WILL LIVE
// Right-click your support text channel in Discord and copy its ID
const PANEL_CHANNEL_ID = 'YOUR_SUPPORT_CHANNEL_ID'; // Replace with your actual channel ID

async function sendTicketPanel() {
    const token = process.env.DISCORD_TOKEN;

    if (!token) {
        console.error("❌ Error: DISCORD_TOKEN is missing from your .env file!");
        return;
    }

    console.log("⏳ Sending ticket panel to Discord...");

    const response = await fetch(`https://discord.com{PANEL_CHANNEL_ID}/messages`, {
        method: 'POST',
        headers: {
            'Authorization': `Bot ${token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            content: "📩 **Need Support?**\nClick the button below to open a private assistance ticket with our team.",
            components: [
                {
                    type: 1, // Action Row
                    components: [
                        {
                            type: 2, // Button component
                            style: 1, // Primary (Blurple color)
                            label: "Open a Ticket",
                            custom_id: "create_ticket",
                            emoji: { name: "📩" }
                        }
                    ]
                }
            ]
        })
    });

    if (response.ok) {
        console.log("✅ Success! The ticket panel has been posted to your server.");
    } else {
        const errorData = await response.json();
        console.error("❌ Failed to send panel:", errorData);
    }
}

sendTicketPanel();