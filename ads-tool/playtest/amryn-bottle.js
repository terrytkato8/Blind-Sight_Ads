// The Amryn wine bottle: Burgundy-style dark glass with the watercolor label (assets/amryn/make_label.py).
// Used by the test room and by tools/export-bottle.html, which writes the same model as glTF for Unreal.
import * as THREE from 'three';

export const BOTTLE = { height: 0.3, labelRadius: 0.0419, labelHeight: 0.11, labelCentreY: 0.088 };

export function buildAmrynBottle(labelTexture) {
  const g = new THREE.Group();
  g.name = 'Amryn_WineBottle';
  // Profile in metres: straight body, long sloping shoulders, slim neck, lip.
  const prof = [[0, 0], [0.039, 0], [0.0415, 0.004], [0.0415, 0.15], [0.039, 0.175], [0.032, 0.2], [0.022, 0.225], [0.0158, 0.245],
    [0.0148, 0.285], [0.0165, 0.287], [0.0165, 0.3], [0, 0.3]].map(([r, y]) => new THREE.Vector2(r, y));
  const glass = new THREE.MeshPhysicalMaterial({ name: 'M_Amryn_Glass', color: 0x0c100c, roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 2.2 });
  const body = new THREE.Mesh(new THREE.LatheGeometry(prof, 64), glass);
  body.name = 'Glass'; body.castShadow = true; g.add(body);
  labelTexture.colorSpace = THREE.SRGBColorSpace; labelTexture.anisotropy = 8;
  const label = new THREE.Mesh(new THREE.CylinderGeometry(BOTTLE.labelRadius, BOTTLE.labelRadius, BOTTLE.labelHeight, 96, 1, true),
    new THREE.MeshStandardMaterial({ name: 'M_Amryn_Label', map: labelTexture, roughness: 0.9 }));
  label.name = 'Label';
  label.position.y = BOTTLE.labelCentreY; label.rotation.y = Math.PI; // texture centre (the wordmark) faces +Z
  g.add(label);
  const anchor = new THREE.Object3D(); anchor.name = 'AdFace'; anchor.position.y = BOTTLE.labelCentreY; g.add(anchor);
  g.userData.anchor = anchor;
  return g;
}
