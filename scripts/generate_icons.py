import os
from PIL import Image, ImageDraw

def create_arc_icon(size):
    # Arc brand colors: Blue #2358D8 (35, 88, 216), Frost #F4F7FA
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    
    # Rounded rectangle
    radius = int(size * 0.25)
    padding = int(size * 0.04)
    rect = [padding, padding, size - padding, size - padding]
    draw.rounded_rectangle(rect, radius=radius, fill=(35, 88, 216, 255))
    
    # Checkmark
    # Scale points
    w = int(size * 0.08)
    # Checkmark points: left, vertex, right
    p1 = (int(size * 0.30), int(size * 0.50))
    p2 = (int(size * 0.44), int(size * 0.64))
    p3 = (int(size * 0.70), int(size * 0.36))
    
    draw.line([p1, p2, p3], fill=(255, 255, 255, 255), width=w, joint="round")
    
    return img

os.makedirs("public/icons", exist_ok=True)

icon192 = create_arc_icon(192)
icon192.save("public/icons/icon-192.png", "PNG")

icon512 = create_arc_icon(512)
icon512.save("public/icons/icon-512.png", "PNG")
icon512.save("public/icons/icon-maskable-512.png", "PNG")
icon192.save("public/apple-touch-icon.png", "PNG")
icon192.save("public/favicon.ico", format="ICO", sizes=[(32, 32), (48, 48), (64, 64)])

print("Icons generated successfully!")
