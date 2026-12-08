"""Generates the Amryn wine label texture (watercolor mountains, green tree, script wordmark).
Output covers the full wrap of the label; the front face is the middle third."""
import random, math
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageChops
import numpy as np

W, H = 2048, 640          # full wrap: width = label circumference
rng = np.random.default_rng(7)
random.seed(7)

paper = np.ones((H, W, 3)) * np.array([247, 246, 241]) / 255.0
# paper grain
paper += (rng.normal(0, 0.012, (H, W, 1)))

def noise_field(h, w, scale, octaves=4, seed=0):
    r = np.random.default_rng(seed)
    out = np.zeros((h, w))
    amp = 1.0
    for o in range(octaves):
        s = max(2, int(scale / (2 ** o)))
        small = r.random((h // s + 2, w // s + 2))
        img = Image.fromarray((small * 255).astype(np.uint8)).resize((w + s * 2, h + s * 2), Image.BICUBIC)
        out += amp * (np.asarray(img)[:h, :w] / 255.0)
        amp *= 0.5
    return out / out.max()

def wash(mask, color, strength):
    """Layer a watercolor wash: soft edges, pigment pooling at the borders, granulation."""
    global paper
    m = Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(6))
    m = np.asarray(m) / 255.0
    edge = np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.FIND_EDGES).filter(ImageFilter.GaussianBlur(3))) / 255.0
    gran = noise_field(H, W, 6, 2, seed=int(strength * 100))
    a = np.clip(m * strength * (0.75 + 0.35 * gran) + edge * strength * 0.6, 0, 1)[..., None]
    c = np.array(color) / 255.0
    paper = paper * (1 - a) + (paper * c) * a   # multiply-style pigment

# Misty mountain ridges across the lower-middle band, lighter as they recede.
xs = np.arange(W)
for i, (base, amp, tone, st) in enumerate([(300, 70, (150, 155, 160), 0.35), (350, 55, (120, 125, 130), 0.45), (400, 40, (95, 100, 105), 0.55)]):
    n = noise_field(1, W, 220 - i * 50, 4, seed=10 + i)[0]
    ridge = base - amp * n - 25 * np.sin(xs / (180 + 40 * i) + i)
    yy = np.arange(H)[:, None]
    mask = (yy > ridge[None, :]) & (yy < ridge[None, :] + 90 + 30 * i)
    fade = np.clip(1 - (yy - ridge[None, :]) / (110 + 30 * i), 0, 1)
    wash(mask * fade, tone, st)

# Mist band
mist = np.exp(-((np.arange(H) - 430) / 50.0) ** 2)[:, None] * np.ones((1, W))
paper = paper * (1 - 0.35 * mist[..., None]) + 0.35 * mist[..., None] * np.array([0.97, 0.97, 0.96])

# Green tree / foliage on the right of the front face (front = middle third).
cx, cy = int(W * 0.60), 330
yy, xx = np.mgrid[0:H, 0:W]
for k in range(140):
    ox = cx + rng.normal(0, 55); oy = cy + rng.normal(-20, 85)
    r = rng.uniform(14, 34)
    blob = ((xx - ox) ** 2 + ((yy - oy) * 1.2) ** 2) < r ** 2
    g = rng.uniform(0, 1)
    color = (int(150 + 40 * g), int(185 + 25 * g), int(120 + 30 * g))
    wash(blob.astype(float), color, rng.uniform(0.10, 0.22))
# trunk hint
trunk = (abs(xx - cx - (yy - 420) * 0.08) < 4) & (yy > 380) & (yy < 520)
wash(trunk.astype(float), (110, 115, 100), 0.4)

img = Image.fromarray((np.clip(paper, 0, 1) * 255).astype(np.uint8))

# Script wordmark, slightly rotated, over the mountains on the front face.
font = ImageFont.truetype('GreatVibes-Regular.ttf', 150)
txt = Image.new('L', (900, 300), 0)
d = ImageDraw.Draw(txt)
d.text((40, 40), 'Amryn', font=font, fill=255)
txt = txt.rotate(6, resample=Image.BICUBIC, expand=True)
ink = Image.new('RGB', txt.size, (38, 38, 40))
bb = txt.getbbox()
x0, y0 = int(W * 0.46 - (bb[0] + bb[2]) / 2), 300 - bb[1] + 40
img.paste(ink, (x0, y0), txt)
# flourish line
d2 = ImageDraw.Draw(img)
pts = [(x0 + bb[0] + 60 + t * 6, y0 + bb[3] - 25 + 8 * math.sin(t / 9)) for t in range(70)]
d2.line(pts, fill=(60, 60, 62), width=3)

img.save('amryn_label.jpg', quality=92)
img.crop((W // 3, 0, 2 * W // 3, H)).save('amryn_label_front.jpg', quality=92)
print('ok', img.size)
