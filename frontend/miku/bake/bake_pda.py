# -*- coding: utf-8 -*-
"""bake_pda.py - Animationen des PDA-Viewers nach Blender übertragen (wie bake_to_blend.py der Toolbar).

Lenkt bake_to_blend.py aus der MultifunctionalToolbar auf diesen Viewer (frontend/miku, bake/bake.html) und
die .blend hier (assets/models/miku/AppearanceMikuBlenderV2.blend) - an der Toolbar ändert sich nichts.
Optionen wie dort (siehe frontend/miku/README.md, "Viewer-Animationen nach Blender übertragen"), z. B.:

  python frontend/miku/bake/bake_pda.py --only Sitzen,Stuhl,Zeigestock --export-glb
  python frontend/miku/bake/bake_pda.py --kleidung Hinsetzen

--export-glb ohne Pfad schreibt assets/models/miku/model.glb (nicht in die Toolbar). Die Toolbar wird neben
diesem Projekt erwartet (..\\MultifunctionalToolbar), sonst --toolbar PFAD angeben. Blender vorher speichern
und schließen - sonst überschreibt das nächste Speichern in Blender das Ergebnis.
"""
import importlib.util
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
VIEWER = os.path.normpath(os.path.join(HERE, ".."))
MODELS = os.path.join(VIEWER, "assets", "models", "miku")
PROJECT = os.path.normpath(os.path.join(VIEWER, "..", ".."))


def main():
    argv = sys.argv[1:]
    toolbar = os.path.normpath(os.path.join(PROJECT, "..", "MultifunctionalToolbar"))
    if "--toolbar" in argv:
        i = argv.index("--toolbar")
        toolbar = argv[i + 1]
        del argv[i:i + 2]
    script = os.path.join(toolbar, "scripts", "_a3d", "blender", "bake_to_blend.py")
    if not os.path.isfile(script):
        sys.exit("bake_to_blend.py nicht gefunden: %s (mit --toolbar PFAD angeben)" % script)
    spec = importlib.util.spec_from_file_location("bake_to_blend", script)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.VIEWER = VIEWER                                     # liefert frontend/miku aus (bake/bake.html)
    mod.MODELS = MODELS                                     # --export-glb ohne Pfad: assets/models/miku/model.glb
    mod.DEFAULT_BLEND = os.path.join(MODELS, "AppearanceMikuBlenderV2.blend")
    sys.argv = [script] + argv
    mod.main()


if __name__ == "__main__":
    main()
