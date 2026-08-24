import asyncio
import os
import base64
import sys
from dotenv import load_dotenv
from emergentintegrations.llm.chat import LlmChat, UserMessage

load_dotenv("/app/backend/.env")
api_key = os.getenv("EMERGENT_LLM_KEY")

CONCEPTS = {
    "concept_1_neural_core": (
        "Ultra-premium mobile app icon for an AI application named 'AI M580'. "
        "A luxurious 3D glowing neural-core orb — a translucent crystalline sphere "
        "filled with intricate silver neural filaments and a bright cyan-white core, "
        "floating on a deep midnight-blue to violet gradient background. Subtle inner "
        "light bloom, soft bokeh sparkles, glossy premium finish. Rounded-square iOS "
        "app icon shape, centered composition, high saturation, strong contrast, "
        "no text, no letters, no words. 1024x1024, ultra sharp, professional Apple/Google "
        "app store quality."
    ),
    "concept_2_prism_m": (
        "Ultra-premium mobile app icon for AI app 'AI M580'. A single bold geometric "
        "monogram letter 'M' built from prismatic diamond glass shards, sharp facets "
        "reflecting iridescent holographic light (magenta, cyan, violet). Set on a jet-black "
        "background with a soft radial glow behind the M. Minimalist, luxury, futuristic. "
        "Rounded-square iOS app icon shape, perfectly centered, only the letter M appears — "
        "no other text, no numbers, no words. 1024x1024, ultra sharp, premium quality."
    ),
    "concept_3_liquid_chrome": (
        "Ultra-premium mobile app icon. A flowing liquid-chrome sculpted letter 'M' "
        "with hyper-glossy metallic reflection and holographic rainbow chrome (electric "
        "blue, hot pink, purple). Placed on a deep gradient background from electric blue "
        "to magenta. Extreme depth, cinematic studio lighting, luxury tech aesthetic. "
        "Rounded-square iOS app icon shape, only the M shape visible — no letters other "
        "than M, no numbers, no words. 1024x1024, ultra sharp, premium quality."
    ),
    "concept_4_ai_spark": (
        "Ultra-premium mobile app icon for AI application 'AI M580'. A minimalist glowing "
        "spark/star burst symbol — 4-pointed asymmetric AI sparkle icon (like a "
        "generative AI symbol) rendered in bright neon cyan and electric violet, with "
        "a soft light aura and small orbiting particles. Set on a deep space "
        "navy-to-purple gradient background. Ultra clean, iconic, instantly recognizable. "
        "Rounded-square iOS app icon shape, centered, no text, no letters, no words. "
        "1024x1024, ultra sharp, professional premium quality."
    ),
}


async def gen_one(name, prompt):
    try:
        chat = LlmChat(api_key=api_key, session_id=f"icon-{name}", system_message="You are an expert app icon designer.")
        chat.with_model("gemini", "gemini-3.1-flash-image-preview").with_params(modalities=["image", "text"])
        msg = UserMessage(text=prompt)
        text, images = await chat.send_message_multimodal_response(msg)
        if images:
            image_bytes = base64.b64decode(images[0]["data"])
            path = f"/app/icon_concepts/{name}.png"
            with open(path, "wb") as f:
                f.write(image_bytes)
            print(f"OK {name} -> {path} ({len(image_bytes)} bytes)")
            return path
        else:
            print(f"FAIL {name}: no image, text={text[:200]}")
            return None
    except Exception as e:
        print(f"ERROR {name}: {e}")
        return None


async def main():
    results = await asyncio.gather(*[gen_one(n, p) for n, p in CONCEPTS.items()])
    print("DONE:", results)


if __name__ == "__main__":
    asyncio.run(main())
