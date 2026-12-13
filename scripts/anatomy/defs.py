# The body map's selection of Z-Anatomy: which source objects become which structures, and their
# names. Plain data, read by build.py (inside Blender). First the runner's lower body and trunk (the
# model's first 582 structures, their ids kept as they were), then the upper body: the back, the
# thorax, the shoulders, the arms, the neck and the head.
#
# Each entry: (source object name without its .l/.r, id without its _l/_r, kind, region, English,
# French, the other French term or None, Latin or None for TA2.csv's). A source with .l and .r
# objects gives two sided structures; one without gives a midline one.
#
# Muscles carry what their split tendons are named from: the French "of" phrase and the Latin
# genitive. Which tendons a lower-body muscle has is MODEL_MUSCLES_AND_TENDONS's
# (src/strength/structures.ts); an upper-body muscle names its own (`ends`, below).

def m(source, id, region, english, french, alt, latin, de, gen):
    return dict(source=source, id=id, kind="muscle", region=region, english=english, french=french,
                french_alt=alt, latin=latin, de=de, gen=gen)

def s(source, id, kind, region, english, french, alt=None, latin=None):
    return dict(source=source, id=id, kind=kind, region=region, english=english, french=french,
                french_alt=alt, latin=latin)

MUSCLES = [
    # Foot
    m("Abductor digiti minimi of foot", "abductor_digiti_minimi_of_foot", "foot", "Abductor digiti minimi of foot", "abducteur du 5e orteil", "abducteur du petit orteil", None, "de l'abducteur du 5e orteil", "musculi abductoris digiti minimi pedis"),
    m("Abductor hallucis", "abductor_hallucis", "foot", "Abductor hallucis", "abducteur de l'hallux", "abducteur du gros orteil", None, "de l'abducteur de l'hallux", "musculi abductoris hallucis"),
    m("Dorsal interossei muscles of foot", "dorsal_interossei_of_foot", "foot", "Dorsal interossei of foot", "interosseux dorsaux du pied", None, None, "des interosseux dorsaux", "musculorum interosseorum dorsalium pedis"),
    m("Extensor digitorum brevis", "extensor_digitorum_brevis", "foot", "Extensor digitorum brevis", "court extenseur des orteils", "pédieux", None, "du court extenseur des orteils", "musculi extensoris digitorum brevis"),
    m("Extensor hallucis brevis", "extensor_hallucis_brevis", "foot", "Extensor hallucis brevis", "court extenseur de l'hallux", "court extenseur du gros orteil", None, "du court extenseur de l'hallux", "musculi extensoris hallucis brevis"),
    m("Flexor digiti minimi of foot", "flexor_digiti_minimi_of_foot", "foot", "Flexor digiti minimi brevis of foot", "court fléchisseur du 5e orteil", "court fléchisseur du petit orteil", None, "du court fléchisseur du 5e orteil", "musculi flexoris digiti minimi brevis pedis"),
    m("Flexor digitorum brevis", "flexor_digitorum_brevis", "foot", "Flexor digitorum brevis", "court fléchisseur des orteils", None, None, "du court fléchisseur des orteils", "musculi flexoris digitorum brevis"),
    m("Lateral head of flexor hallucis brevis", "lateral_head_of_flexor_hallucis_brevis", "foot", "Flexor hallucis brevis, lateral head", "court fléchisseur de l'hallux, chef latéral", "court fléchisseur du gros orteil (chef latéral)", "Caput laterale musculi flexoris hallucis brevis", "du court fléchisseur de l'hallux", "capitis lateralis musculi flexoris hallucis brevis"),
    m("Medial head of flexor hallucis brevis", "medial_head_of_flexor_hallucis_brevis", "foot", "Flexor hallucis brevis, medial head", "court fléchisseur de l'hallux, chef médial", "court fléchisseur du gros orteil (chef médial)", "Caput mediale musculi flexoris hallucis brevis", "du court fléchisseur de l'hallux", "capitis medialis musculi flexoris hallucis brevis"),
    m("Lumbrical muscles of foot", "lumbrical_of_foot", "foot", "Lumbricals of foot", "lombricaux du pied", None, None, "des lombricaux", "musculorum lumbricalium pedis"),
    m("Oblique head of adductor hallucis", "oblique_head_of_adductor_hallucis", "foot", "Adductor hallucis, oblique head", "adducteur de l'hallux, chef oblique", "adducteur du gros orteil (chef oblique)", "Caput obliquum musculi adductoris hallucis", "de l'adducteur de l'hallux", "capitis obliqui musculi adductoris hallucis"),
    m("Transverse head of adductor hallucis", "transverse_head_of_adductor_hallucis", "foot", "Adductor hallucis, transverse head", "adducteur de l'hallux, chef transverse", "adducteur du gros orteil (chef transverse)", "Caput transversum musculi adductoris hallucis", "de l'adducteur de l'hallux", "capitis transversi musculi adductoris hallucis"),
    m("(Opponens digiti minimi muscle of foot)", "opponens_digiti_minimi_of_foot", "foot", "Opponens digiti minimi of foot", "opposant du 5e orteil", None, "Musculus opponens digiti minimi pedis", "de l'opposant du 5e orteil", "musculi opponentis digiti minimi pedis"),
    m("Plantar interossei muscles", "plantar_interossei", "foot", "Plantar interossei", "interosseux plantaires", None, None, "des interosseux plantaires", "musculorum interosseorum plantarium"),
    m("Quadratus plantae muscle", "quadratus_plantae", "foot", "Quadratus plantae", "carré plantaire", "chair carrée de Sylvius", None, "du carré plantaire", "musculi quadrati plantae"),
    # Leg
    m("Extensor digitorum longus", "extensor_digitorum_longus", "leg", "Extensor digitorum longus", "long extenseur des orteils", "extenseur commun des orteils", None, "du long extenseur des orteils", "musculi extensoris digitorum longi"),
    m("Extensor hallucis longus", "extensor_hallucis_longus", "leg", "Extensor hallucis longus", "long extenseur de l'hallux", "extenseur propre du gros orteil", None, "du long extenseur de l'hallux", "musculi extensoris hallucis longi"),
    m("Fibularis brevis muscle", "fibularis_brevis", "leg", "Fibularis brevis (peroneus brevis)", "court fibulaire", "court péronier latéral", None, "du court fibulaire", "musculi fibularis brevis"),
    m("Fibularis longus muscle", "fibularis_longus", "leg", "Fibularis longus (peroneus longus)", "long fibulaire", "long péronier latéral", None, "du long fibulaire", "musculi fibularis longi"),
    m("Fibularis tertius muscle", "fibularis_tertius", "leg", "Fibularis tertius (peroneus tertius)", "troisième fibulaire", "péronier antérieur", None, "du troisième fibulaire", "musculi fibularis tertii"),
    m("Flexor digitorum longus", "flexor_digitorum_longus", "leg", "Flexor digitorum longus", "long fléchisseur des orteils", "fléchisseur commun des orteils", None, "du long fléchisseur des orteils", "musculi flexoris digitorum longi"),
    m("Flexor hallucis longus", "flexor_hallucis_longus", "leg", "Flexor hallucis longus", "long fléchisseur de l'hallux", "long fléchisseur propre du gros orteil", None, "du long fléchisseur de l'hallux", "musculi flexoris hallucis longi"),
    m("Lateral head of gastrocnemius", "lateral_head_of_gastrocnemius", "leg", "Gastrocnemius, lateral head (calf)", "gastrocnémien latéral (mollet)", "jumeau externe", "Caput laterale musculi gastrocnemii", "du gastrocnémien latéral", "capitis lateralis musculi gastrocnemii"),
    m("Medial head of gastrocnemius", "medial_head_of_gastrocnemius", "leg", "Gastrocnemius, medial head (calf)", "gastrocnémien médial (mollet)", "jumeau interne", "Caput mediale musculi gastrocnemii", "du gastrocnémien médial", "capitis medialis musculi gastrocnemii"),
    m("Plantaris muscle", "plantaris", "leg", "Plantaris", "plantaire", "plantaire grêle", None, "du plantaire", "musculi plantaris"),
    m("Popliteus muscle", "popliteus", "knee", "Popliteus", "poplité", None, None, "du poplité", "musculi poplitei"),
    m("Soleus muscle", "soleus", "leg", "Soleus (calf)", "soléaire (mollet)", None, None, "du soléaire", "musculi solei"),
    m("Tibialis anterior muscle", "tibialis_anterior", "leg", "Tibialis anterior", "tibial antérieur", "jambier antérieur", None, "du tibial antérieur", "musculi tibialis anterioris"),
    m("Tibialis posterior muscle", "tibialis_posterior", "leg", "Tibialis posterior", "tibial postérieur", "jambier postérieur", None, "du tibial postérieur", "musculi tibialis posterioris"),
    # Thigh
    m("Adductor brevis", "adductor_brevis", "thigh", "Adductor brevis", "court adducteur", "petit adducteur", None, "du court adducteur", "musculi adductoris brevis"),
    m("Adductor longus", "adductor_longus", "thigh", "Adductor longus", "long adducteur", "moyen adducteur", None, "du long adducteur", "musculi adductoris longi"),
    m("Adductor magnus", "adductor_magnus", "thigh", "Adductor magnus", "grand adducteur", None, None, "du grand adducteur", "musculi adductoris magni"),
    m("(Adductor minimus)", "adductor_minimus", "thigh", "Adductor minimus (upper part of adductor magnus)", "adducteur minime", "faisceau supérieur du grand adducteur", "Musculus adductor minimus", "de l'adducteur minime", "musculi adductoris minimi"),
    m("Gracilis muscle", "gracilis", "thigh", "Gracilis", "gracile", "droit interne", None, "du gracile", "musculi gracilis"),
    m("Long head of biceps femoris", "long_head_of_biceps_femoris", "thigh", "Biceps femoris, long head (hamstring)", "biceps fémoral, chef long (ischio-jambier)", "longue portion du biceps crural", "Caput longum musculi bicipitis femoris", "du chef long du biceps fémoral", "capitis longi musculi bicipitis femoris"),
    m("Short head of biceps femoris", "short_head_of_biceps_femoris", "thigh", "Biceps femoris, short head (hamstring)", "biceps fémoral, chef court (ischio-jambier)", "courte portion du biceps crural", "Caput breve musculi bicipitis femoris", "du chef court du biceps fémoral", "capitis brevis musculi bicipitis femoris"),
    m("Semimembranosus muscle", "semimembranosus", "thigh", "Semimembranosus (hamstring)", "semi-membraneux (ischio-jambier)", "demi-membraneux", None, "du semi-membraneux", "musculi semimembranosi"),
    m("Semitendinosus muscle", "semitendinosus", "thigh", "Semitendinosus (hamstring)", "semi-tendineux (ischio-jambier)", "demi-tendineux", None, "du semi-tendineux", "musculi semitendinosi"),
    m("Sartorius muscle", "sartorius", "thigh", "Sartorius", "sartorius", "couturier", None, "du sartorius", "musculi sartorii"),
    m("Rectus femoris muscle", "rectus_femoris", "thigh", "Rectus femoris (quadriceps)", "droit fémoral (quadriceps)", "droit antérieur", None, "du droit fémoral", "musculi recti femoris"),
    m("Vastus intermedius muscle", "vastus_intermedius", "thigh", "Vastus intermedius (quadriceps)", "vaste intermédiaire (quadriceps)", "crural", None, "du vaste intermédiaire", "musculi vasti intermedii"),
    m("Vastus lateralis muscle", "vastus_lateralis", "thigh", "Vastus lateralis (quadriceps)", "vaste latéral (quadriceps)", "vaste externe", None, "du vaste latéral", "musculi vasti lateralis"),
    m("Vastus medialis muscle", "vastus_medialis", "thigh", "Vastus medialis (quadriceps)", "vaste médial (quadriceps)", "vaste interne", None, "du vaste médial", "musculi vasti medialis"),
    m("Pectineus muscle", "pectineus", "thigh", "Pectineus", "pectiné", None, None, "du pectiné", "musculi pectinei"),
    m("Tensor fasciae latae", "tensor_fasciae_latae", "hip", "Tensor fasciae latae", "tenseur du fascia lata", None, None, "du tenseur du fascia lata", "musculi tensoris fasciae latae"),
    # Hip
    m("Gluteus maximus muscle", "gluteus_maximus", "hip", "Gluteus maximus", "grand fessier", "grand glutéal", None, "du grand fessier", "musculi glutei maximi"),
    m("Gluteus medius muscle", "gluteus_medius", "hip", "Gluteus medius", "moyen fessier", "moyen glutéal", None, "du moyen fessier", "musculi glutei medii"),
    m("Gluteus minimus muscle", "gluteus_minimus", "hip", "Gluteus minimus", "petit fessier", "petit glutéal", None, "du petit fessier", "musculi glutei minimi"),
    m("Iliacus muscle", "iliacus", "hip", "Iliacus (iliopsoas)", "iliaque (psoas-iliaque)", "muscle iliaque", None, "de l'iliaque", "musculi iliaci"),
    m("Psoas major", "psoas_major", "lumbar", "Psoas major (iliopsoas)", "grand psoas (psoas-iliaque)", "psoas", None, "du grand psoas", "musculi psoatis majoris"),
    m("Inferior gemellus muscle", "inferior_gemellus", "hip", "Inferior gemellus", "jumeau inférieur", None, None, "du jumeau inférieur", "musculi gemelli inferioris"),
    m("Superior gemellus muscle", "superior_gemellus", "hip", "Superior gemellus", "jumeau supérieur", None, None, "du jumeau supérieur", "musculi gemelli superioris"),
    m("Obturator externus", "obturator_externus", "hip", "Obturator externus", "obturateur externe", None, None, "de l'obturateur externe", "musculi obturatorii externi"),
    m("Obturator internus", "obturator_internus", "hip", "Obturator internus", "obturateur interne", None, None, "de l'obturateur interne", "musculi obturatorii interni"),
    m("Piriformis muscle", "piriformis", "hip", "Piriformis", "piriforme", "pyramidal du bassin", None, "du piriforme", "musculi piriformis"),
    m("Quadratus femoris muscle", "quadratus_femoris", "hip", "Quadratus femoris", "carré fémoral", "carré crural", None, "du carré fémoral", "musculi quadrati femoris"),
    # Pelvic floor
    m("Coccygeus muscle", "coccygeus", "pelvis", "Coccygeus (pelvic floor)", "coccygien (plancher pelvien)", "ischio-coccygien", None, "du coccygien", "musculi coccygei"),
    m("Iliococcygeus muscle", "iliococcygeus", "pelvis", "Iliococcygeus (levator ani)", "ilio-coccygien (releveur de l'anus)", None, None, "de l'ilio-coccygien", "musculi iliococcygei"),
    m("Pubococcygeus muscle", "pubococcygeus", "pelvis", "Pubococcygeus (levator ani)", "pubo-coccygien (releveur de l'anus)", None, None, "du pubo-coccygien", "musculi pubococcygei"),
    m("Pubo-analis muscle", "pubo_analis", "pelvis", "Puboanalis (levator ani)", "pubo-anal (releveur de l'anus)", None, None, "du pubo-anal", "musculi puboanalis"),
    # Trunk
    m("Diaphragm", "diaphragm", "core", "Diaphragm", "diaphragme", None, None, "du diaphragme", "diaphragmatis"),
    m("External abdominal oblique muscle", "external_abdominal_oblique", "core", "External abdominal oblique", "oblique externe de l'abdomen", "grand oblique", None, "de l'oblique externe", "musculi obliqui externi abdominis"),
    m("Internal abdominal oblique muscle", "internal_abdominal_oblique", "core", "Internal abdominal oblique", "oblique interne de l'abdomen", "petit oblique", None, "de l'oblique interne", "musculi obliqui interni abdominis"),
    m("Transversus abdominis muscle", "transversus_abdominis", "core", "Transversus abdominis", "transverse de l'abdomen", None, None, "du transverse de l'abdomen", "musculi transversi abdominis"),
    m("Rectus abdominis muscle", "rectus_abdominis", "core", "Rectus abdominis", "droit de l'abdomen", "grand droit", None, "du droit de l'abdomen", "musculi recti abdominis"),
    m("Pyramidalis muscle", "pyramidalis", "core", "Pyramidalis", "pyramidal de l'abdomen", None, None, "du pyramidal de l'abdomen", "musculi pyramidalis"),
    m("Quadratus lumborum muscle", "quadratus_lumborum", "lumbar", "Quadratus lumborum", "carré des lombes", None, None, "du carré des lombes", "musculi quadrati lumborum"),
    m("Iliocostalis lumborum muscle", "iliocostalis_lumborum", "lumbar", "Iliocostalis lumborum (erector spinae)", "ilio-costal des lombes (érecteur du rachis)", "paravertébraux lombaires", None, "de l'ilio-costal des lombes", "musculi iliocostalis lumborum"),
    m("Longissimus thoracis muscle", "longissimus_thoracis", "lumbar", "Longissimus thoracis (erector spinae)", "longissimus du thorax (érecteur du rachis)", "long dorsal", None, "du longissimus du thorax", "musculi longissimi thoracis"),
    m("Multifidus lumborum muscle", "multifidus_lumborum", "lumbar", "Multifidus lumborum", "multifide des lombes", "multifidus", None, "du multifide", "musculi multifidi lumborum"),
    m("Dorsal parts of lateral intertransversarii lumborum muscles", "dorsal_parts_of_lateral_intertransversarii_lumborum", "lumbar", "Lateral intertransversarii lumborum, dorsal parts", "intertransversaires latéraux des lombes, partie dorsale", None, "Partes dorsales musculorum intertransversariorum lateralium lumborum", "des intertransversaires", "partium dorsalium musculorum intertransversariorum lateralium lumborum"),
    m("Ventral parts of lateral intertransversarii lumborum muscles", "ventral_parts_of_lateral_intertransversarii_lumborum", "lumbar", "Lateral intertransversarii lumborum, ventral parts", "intertransversaires latéraux des lombes, partie ventrale", None, "Partes ventrales musculorum intertransversariorum lateralium lumborum", "des intertransversaires", "partium ventralium musculorum intertransversariorum lateralium lumborum"),
]

# Whole-object tendons (not split from a belly)
TENDONS = [
    s("Calcaneal tendon", "calcaneal_tendon", "tendon", "ankle", "Achilles tendon (calcaneal tendon)", "tendon d'Achille", "tendon calcanéen", "Tendo calcaneus"),
    s("Tendon of extensor digitorum longus", "tendon_of_extensor_digitorum_longus", "tendon", "foot", "Tendons of extensor digitorum longus (dorsum of foot)", "tendons du long extenseur des orteils (dos du pied)", None, "Tendines musculi extensoris digitorum longi"),
]

# Made from the quadriceps' distal tendons, split at the patella's lower quarter (build.py)
QUADRICEPS = {
    "heads": ["rectus_femoris", "vastus_lateralis", "vastus_intermedius", "vastus_medialis"],
    "quadriceps_tendon": s(None, "quadriceps_tendon", "tendon", "knee", "Quadriceps tendon", "tendon quadricipital", None, "Tendo musculi quadricipitis femoris"),
    "patellar_ligament": s(None, "patellar_ligament", "tendon", "knee", "Patellar tendon (patellar ligament)", "tendon rotulien", "ligament patellaire", "Ligamentum patellae"),
}

B, L, C, F, U, P = "bone", "ligament", "cartilage", "fascia", "bursa", "fat_pad"

BONES = [
    s("Sacrum", "sacrum", B, "pelvis", "Sacrum", "sacrum", None, "Os sacrum"),
    s("Coccyx", "coccyx", B, "pelvis", "Coccyx", "coccyx", None, "Os coccygis"),
    s("Vertebra L1", "vertebra_l1", B, "lumbar", "Vertebra L1", "vertèbre L1", "1re vertèbre lombaire", "Vertebra lumbalis I"),
    s("Vertebra L2", "vertebra_l2", B, "lumbar", "Vertebra L2", "vertèbre L2", "2e vertèbre lombaire", "Vertebra lumbalis II"),
    s("Vertebra L3", "vertebra_l3", B, "lumbar", "Vertebra L3", "vertèbre L3", "3e vertèbre lombaire", "Vertebra lumbalis III"),
    s("Vertebra L4", "vertebra_l4", B, "lumbar", "Vertebra L4", "vertèbre L4", "4e vertèbre lombaire", "Vertebra lumbalis IV"),
    s("Vertebra L5", "vertebra_l5", B, "lumbar", "Vertebra L5", "vertèbre L5", "5e vertèbre lombaire", "Vertebra lumbalis V"),
    s("Femur", "femur", B, "thigh", "Femur", "fémur", None, "Femur"),
    s("Patella", "patella", B, "knee", "Patella (kneecap)", "rotule", "patella", "Patella"),
    s("Tibia", "tibia", B, "leg", "Tibia", "tibia", None, "Tibia"),
    s("Fibula", "fibula", B, "leg", "Fibula", "fibula", "péroné", "Fibula"),
    s("Talus", "talus", B, "ankle", "Talus", "talus", "astragale", "Talus"),
    s("Calcaneus", "calcaneus", B, "foot", "Calcaneus (heel bone)", "calcanéus", "calcanéum", "Calcaneus"),
    s("Navicular bone", "navicular_bone", B, "foot", "Navicular", "os naviculaire", "scaphoïde tarsien", "Os naviculare"),
    s("Cuboid bone", "cuboid_bone", B, "foot", "Cuboid", "cuboïde", None, "Os cuboideum"),
    s("Medial cuneiform bone", "medial_cuneiform_bone", B, "foot", "Medial cuneiform", "cunéiforme médial", "1er cunéiforme", "Os cuneiforme mediale"),
    s("Intermediate cuneiform bone", "intermediate_cuneiform_bone", B, "foot", "Intermediate cuneiform", "cunéiforme intermédiaire", "2e cunéiforme", "Os cuneiforme intermedium"),
    s("Lateral cuneiform bone", "lateral_cuneiform_bone", B, "foot", "Lateral cuneiform", "cunéiforme latéral", "3e cunéiforme", "Os cuneiforme laterale"),
    s("First metatarsal bone", "first_metatarsal_bone", B, "foot", "First metatarsal", "1er métatarsien", None, "Os metatarsi I"),
    s("Second metatarsal bone", "second_metatarsal_bone", B, "foot", "Second metatarsal", "2e métatarsien", None, "Os metatarsi II"),
    s("Third metatarsal bone", "third_metatarsal_bone", B, "foot", "Third metatarsal", "3e métatarsien", None, "Os metatarsi III"),
    s("Fourth metatarsal bone", "fourth_metatarsal_bone", B, "foot", "Fourth metatarsal", "4e métatarsien", None, "Os metatarsi IV"),
    s("Fifth metatarsal bone", "fifth_metatarsal_bone", B, "foot", "Fifth metatarsal", "5e métatarsien", None, "Os metatarsi V"),
    s("Proximal phalanx of first finger of foot", "proximal_phalanx_of_great_toe", B, "foot", "Proximal phalanx of great toe", "phalange proximale de l'hallux", "1re phalange du gros orteil", "Phalanx proximalis hallucis"),
    s("Distal phalanx of first finger of foot", "distal_phalanx_of_great_toe", B, "foot", "Distal phalanx of great toe", "phalange distale de l'hallux", "2e phalange du gros orteil", "Phalanx distalis hallucis"),
    s("Proximal phalanx of second finger of foot", "proximal_phalanx_of_second_toe", B, "foot", "Proximal phalanx of second toe", "phalange proximale du 2e orteil", None, "Phalanx proximalis digiti secundi pedis"),
    s("Middle phalanx of second finger of foot", "middle_phalanx_of_second_toe", B, "foot", "Middle phalanx of second toe", "phalange moyenne du 2e orteil", None, "Phalanx media digiti secundi pedis"),
    s("Distal phalanx of second finger of foot", "distal_phalanx_of_second_toe", B, "foot", "Distal phalanx of second toe", "phalange distale du 2e orteil", None, "Phalanx distalis digiti secundi pedis"),
    s("Proximal phalanx of third finger of foot", "proximal_phalanx_of_third_toe", B, "foot", "Proximal phalanx of third toe", "phalange proximale du 3e orteil", None, "Phalanx proximalis digiti tertii pedis"),
    s("Middle phalanx of third finger of foot", "middle_phalanx_of_third_toe", B, "foot", "Middle phalanx of third toe", "phalange moyenne du 3e orteil", None, "Phalanx media digiti tertii pedis"),
    s("Distal phalanx of third finger of foot", "distal_phalanx_of_third_toe", B, "foot", "Distal phalanx of third toe", "phalange distale du 3e orteil", None, "Phalanx distalis digiti tertii pedis"),
    s("Proximal phalanx of fourth finger of foot", "proximal_phalanx_of_fourth_toe", B, "foot", "Proximal phalanx of fourth toe", "phalange proximale du 4e orteil", None, "Phalanx proximalis digiti quarti pedis"),
    s("Middle phalanx of fourth finger of foot", "middle_phalanx_of_fourth_toe", B, "foot", "Middle phalanx of fourth toe", "phalange moyenne du 4e orteil", None, "Phalanx media digiti quarti pedis"),
    s("Distal phalanx of fourth finger of foot", "distal_phalanx_of_fourth_toe", B, "foot", "Distal phalanx of fourth toe", "phalange distale du 4e orteil", None, "Phalanx distalis digiti quarti pedis"),
    s("Proximal phalanx of fifth finger of foot", "proximal_phalanx_of_fifth_toe", B, "foot", "Proximal phalanx of fifth toe", "phalange proximale du 5e orteil", None, "Phalanx proximalis digiti minimi pedis"),
    s("Middle phalanx of fifth finger of foot", "middle_phalanx_of_fifth_toe", B, "foot", "Middle phalanx of fifth toe", "phalange moyenne du 5e orteil", None, "Phalanx media digiti minimi pedis"),
    s("Distal phalanx of fifth finger of foot", "distal_phalanx_of_fifth_toe", B, "foot", "Distal phalanx of fifth toe", "phalange distale du 5e orteil", None, "Phalanx distalis digiti minimi pedis"),
    s("Sesamoid bones of foot", "sesamoid_bones_of_foot", B, "foot", "Sesamoid bones of great toe", "sésamoïdes de l'hallux", "os sésamoïdes du pied", "Ossa sesamoidea pedis"),
]

# The hip bone split by its materials (ilium, ischium, pubis); its cartilages go to the part they touch
HIP_BONE = {
    "source": "Hip bone",
    "parts": {
        "Bone-6": s(None, "ilium", B, "pelvis", "Ilium (hip bone)", "ilion (os coxal)", "os iliaque", "Os ilium"),
        "Bone-7": s(None, "ischium", B, "pelvis", "Ischium (hip bone)", "ischion (os coxal)", None, "Os ischii"),
        "Bone-1": s(None, "pubis", B, "pelvis", "Pubis (hip bone)", "pubis (os coxal)", None, "Os pubis"),
    },
}

# Articular cartilages split from their bones' Cartilage faces: (bone source, which piece, structure)
CARTILAGES_OF_BONES = [
    ("Femur", "top", s(None, "articular_cartilage_of_femoral_head", C, "hip", "Articular cartilage of femoral head", "cartilage de la tête fémorale", None, "Cartilago articularis capitis femoris")),
    ("Femur", "bottom", s(None, "articular_cartilage_of_femoral_condyles", C, "knee", "Articular cartilage of femoral condyles and trochlea", "cartilage des condyles et de la trochlée fémorale", "cartilage fémoral du genou", "Cartilago articularis condylorum femoris")),
    ("Patella", "all", s(None, "articular_cartilage_of_patella", C, "knee", "Articular cartilage of patella", "cartilage rotulien", "cartilage patellaire", "Cartilago articularis patellae")),
    ("Tibia", "plateau", s(None, "articular_cartilage_of_tibial_plateau", C, "knee", "Articular cartilage of tibial plateau", "cartilage du plateau tibial", None, "Cartilago articularis facierum articularium superiorum tibiae")),
    ("Talus", "highest", s(None, "articular_cartilage_of_talar_dome", C, "ankle", "Articular cartilage of talar dome", "cartilage du dôme du talus", "cartilage de la trochlée du talus", "Cartilago articularis trochleae tali")),
]

LIGAMENTS = [
    # Knee
    s("Anterior cruciate ligament", "anterior_cruciate_ligament", L, "knee", "Anterior cruciate ligament (ACL)", "ligament croisé antérieur (LCA)"),
    s("Posterior cruciate ligament", "posterior_cruciate_ligament", L, "knee", "Posterior cruciate ligament (PCL)", "ligament croisé postérieur (LCP)"),
    s("Fibular collateral ligament", "fibular_collateral_ligament", L, "knee", "Lateral collateral ligament of knee (fibular collateral ligament)", "ligament collatéral latéral du genou", "ligament latéral externe (LLE)"),
    s("Superficial part of tibial collateral ligament", "superficial_part_of_tibial_collateral_ligament", L, "knee", "Medial collateral ligament of knee, superficial part", "ligament collatéral médial du genou, faisceau superficiel", "ligament latéral interne (LLI)", "Pars superficialis ligamenti collateralis tibialis"),
    s("Deep part of tibial collateral ligament", "deep_part_of_tibial_collateral_ligament", L, "knee", "Medial collateral ligament of knee, deep part", "ligament collatéral médial du genou, faisceau profond", "ligament latéral interne, faisceau profond", "Pars profunda ligamenti collateralis tibialis"),
    s("Oblique popliteal ligament", "oblique_popliteal_ligament", L, "knee", "Oblique popliteal ligament", "ligament poplité oblique"),
    s("Arcuate popliteal ligament", "arcuate_popliteal_ligament", L, "knee", "Arcuate popliteal ligament", "ligament poplité arqué"),
    s("Popliteofibular ligament", "popliteofibular_ligament", L, "knee", "Popliteofibular ligament", "ligament poplitéo-fibulaire"),
    s("Transverse ligament of knee", "transverse_ligament_of_knee", L, "knee", "Transverse ligament of knee", "ligament transverse du genou", "ligament jugal"),
    s("Meniscopatellar ligament", "meniscopatellar_ligament", L, "knee", "Meniscopatellar ligament", "ligament ménisco-patellaire", "aileron ménisco-rotulien"),
    s("Anterior meniscotibial ligament (Medial meniscus)", "anterior_meniscotibial_ligament_of_medial_meniscus", L, "knee", "Anterior meniscotibial ligament of medial meniscus", "ligament ménisco-tibial antérieur du ménisque médial", "corne antérieure du ménisque interne", "Ligamentum meniscotibiale anterius menisci medialis"),
    s("Posterior meniscotibial ligament (Medial meniscus)", "posterior_meniscotibial_ligament_of_medial_meniscus", L, "knee", "Posterior meniscotibial ligament of medial meniscus", "ligament ménisco-tibial postérieur du ménisque médial", "corne postérieure du ménisque interne", "Ligamentum meniscotibiale posterius menisci medialis"),
    s("Anterior meniscotibial ligament (Lateral meniscus)", "anterior_meniscotibial_ligament_of_lateral_meniscus", L, "knee", "Anterior meniscotibial ligament of lateral meniscus", "ligament ménisco-tibial antérieur du ménisque latéral", "corne antérieure du ménisque externe", "Ligamentum meniscotibiale anterius menisci lateralis"),
    s("Posterior meniscotibial ligament (Lateral meniscus)", "posterior_meniscotibial_ligament_of_lateral_meniscus", L, "knee", "Posterior meniscotibial ligament of lateral meniscus", "ligament ménisco-tibial postérieur du ménisque latéral", "corne postérieure du ménisque externe", "Ligamentum meniscotibiale posterius menisci lateralis"),
    s("Anterior ligament of fibular head", "anterior_ligament_of_fibular_head", L, "knee", "Anterior ligament of fibular head", "ligament antérieur de la tête de la fibula", "ligament antérieur de la tête du péroné"),
    s("Posterior ligament of fibular head", "posterior_ligament_of_fibular_head", L, "knee", "Posterior ligament of fibular head", "ligament postérieur de la tête de la fibula", "ligament postérieur de la tête du péroné"),
    s("Interosseous membrane of leg", "interosseous_membrane_of_leg", L, "leg", "Interosseous membrane of leg", "membrane interosseuse de la jambe"),
    # Ankle
    s("Anterior tibiofibular ligament", "anterior_tibiofibular_ligament", L, "ankle", "Anterior inferior tibiofibular ligament (syndesmosis)", "ligament tibio-fibulaire antérieur (syndesmose)", "ligament péronéo-tibial antérieur", "Ligamentum tibiofibulare anterius"),
    s("Posterior tibiofibular ligament", "posterior_tibiofibular_ligament", L, "ankle", "Posterior inferior tibiofibular ligament (syndesmosis)", "ligament tibio-fibulaire postérieur (syndesmose)", "ligament péronéo-tibial postérieur", "Ligamentum tibiofibulare posterius"),
    s("Transverse tibiofibular ligament", "transverse_tibiofibular_ligament", L, "ankle", "Transverse tibiofibular ligament", "ligament tibio-fibulaire transverse", None, "Ligamentum tibiofibulare transversum"),
    s("Anterior talofibular ligament", "anterior_talofibular_ligament", L, "ankle", "Anterior talofibular ligament (ATFL)", "ligament talo-fibulaire antérieur (LTFA)", "faisceau antérieur du ligament latéral externe de la cheville"),
    s("Calcaneofibular ligament", "calcaneofibular_ligament", L, "ankle", "Calcaneofibular ligament", "ligament calcanéo-fibulaire", "faisceau moyen du ligament latéral externe de la cheville"),
    s("Posterior talofibular ligament", "posterior_talofibular_ligament", L, "ankle", "Posterior talofibular ligament", "ligament talo-fibulaire postérieur", "faisceau postérieur du ligament latéral externe de la cheville"),
    s("Tibionavicular ligament", "tibionavicular_ligament", L, "ankle", "Tibionavicular part of deltoid ligament", "ligament tibio-naviculaire (ligament deltoïde)", "ligament latéral interne de la cheville", "Pars tibionavicularis ligamenti collateralis medialis"),
    s("Tibiocalcaneal ligament", "tibiocalcaneal_ligament", L, "ankle", "Tibiocalcaneal part of deltoid ligament", "ligament tibio-calcanéen (ligament deltoïde)", "ligament latéral interne de la cheville", "Pars tibiocalcanea ligamenti collateralis medialis"),
    s("Posterior tibiotalar ligament", "posterior_tibiotalar_ligament", L, "ankle", "Posterior tibiotalar part of deltoid ligament", "ligament tibio-talien postérieur (ligament deltoïde)", "ligament latéral interne de la cheville", "Pars tibiotalaris posterior ligamenti collateralis medialis"),
    # Foot
    s("Talonavicular ligament", "talonavicular_ligament", L, "foot", "Talonavicular ligament", "ligament talo-naviculaire"),
    s("Anterior talocalcaneal ligament", "anterior_talocalcaneal_ligament", L, "foot", "Anterior talocalcaneal ligament", "ligament talo-calcanéen antérieur"),
    s("Medial talocalcaneal ligament", "medial_talocalcaneal_ligament", L, "foot", "Medial talocalcaneal ligament", "ligament talo-calcanéen médial"),
    s("Lateral talocalcaneal ligament", "lateral_talocalcaneal_ligament", L, "foot", "Lateral talocalcaneal ligament", "ligament talo-calcanéen latéral"),
    s("Posterior talocalcaneal ligament", "posterior_talocalcaneal_ligament", L, "foot", "Posterior talocalcaneal ligament", "ligament talo-calcanéen postérieur"),
    s("Talocalcaneal interosseous ligament", "talocalcaneal_interosseous_ligament", L, "foot", "Interosseous talocalcaneal ligament", "ligament talo-calcanéen interosseux", "ligament en haie"),
    s("Calcaneonavicular ligament", "calcaneonavicular_ligament", L, "foot", "Calcaneonavicular ligament (bifurcate ligament)", "ligament calcanéo-naviculaire (ligament bifurqué)", "ligament en Y de Chopart", "Ligamentum calcaneonaviculare"),
    s("Calcaneocuboid ligament", "calcaneocuboid_ligament", L, "foot", "Calcaneocuboid ligament (bifurcate ligament)", "ligament calcanéo-cuboïdien (ligament bifurqué)", "ligament en Y de Chopart", "Ligamentum calcaneocuboideum"),
    s("Dorsal calcaneocuboid ligament", "dorsal_calcaneocuboid_ligament", L, "foot", "Dorsal calcaneocuboid ligament", "ligament calcanéo-cuboïdien dorsal"),
    s("Plantar calcaneonavicular ligament", "plantar_calcaneonavicular_ligament", L, "foot", "Plantar calcaneonavicular ligament (spring ligament)", "ligament calcanéo-naviculaire plantaire", "spring ligament"),
    s("Plantar calcaneocuboid ligament", "plantar_calcaneocuboid_ligament", L, "foot", "Plantar calcaneocuboid ligament (short plantar ligament)", "ligament calcanéo-cuboïdien plantaire", "petit ligament plantaire"),
    s("Long plantar ligament", "long_plantar_ligament", L, "foot", "Long plantar ligament", "grand ligament plantaire", "ligament plantaire long"),
    s("Dorsal cuneonavicular ligaments", "dorsal_cuneonavicular_ligaments", L, "foot", "Dorsal cuneonavicular ligaments", "ligaments cunéo-naviculaires dorsaux"),
    s("Plantar cuneonavicular ligaments", "plantar_cuneonavicular_ligaments", L, "foot", "Plantar cuneonavicular ligaments", "ligaments cunéo-naviculaires plantaires"),
    s("Dorsal cuboideonavicular ligament", "dorsal_cuboideonavicular_ligament", L, "foot", "Dorsal cuboideonavicular ligament", "ligament cuboïdo-naviculaire dorsal"),
    s("Plantar cuboideonavicular ligament", "plantar_cuboideonavicular_ligament", L, "foot", "Plantar cuboideonavicular ligament", "ligament cuboïdo-naviculaire plantaire"),
    s("Dorsal intercuneiform ligaments", "dorsal_intercuneiform_ligaments", L, "foot", "Dorsal intercuneiform ligaments", "ligaments intercunéiformes dorsaux"),
    s("Plantar intercuneiform ligaments", "plantar_intercuneiform_ligaments", L, "foot", "Plantar intercuneiform ligaments", "ligaments intercunéiformes plantaires"),
    s("Intercuneiform interosseous ligaments", "intercuneiform_interosseous_ligaments", L, "foot", "Interosseous intercuneiform ligaments", "ligaments intercunéiformes interosseux"),
    s("Dorsal cuneocuboid ligament", "dorsal_cuneocuboid_ligament", L, "foot", "Dorsal cuneocuboid ligament", "ligament cunéo-cuboïdien dorsal"),
    s("Plantar cuneocuboid ligament", "plantar_cuneocuboid_ligament", L, "foot", "Plantar cuneocuboid ligament", "ligament cunéo-cuboïdien plantaire"),
    s("Cuneocuboid interosseous ligament", "cuneocuboid_interosseous_ligament", L, "foot", "Interosseous cuneocuboid ligament", "ligament cunéo-cuboïdien interosseux"),
    s("Dorsal tarsometatarsal ligaments", "dorsal_tarsometatarsal_ligaments", L, "foot", "Dorsal tarsometatarsal ligaments (Lisfranc joint)", "ligaments tarso-métatarsiens dorsaux (Lisfranc)", None, "Ligamenta tarsometatarsalia dorsalia"),
    s("Plantar tarsometatarsal ligaments", "plantar_tarsometatarsal_ligaments", L, "foot", "Plantar tarsometatarsal ligaments (Lisfranc joint)", "ligaments tarso-métatarsiens plantaires (Lisfranc)", None, "Ligamenta tarsometatarsalia plantaria"),
    s("Cuneometatarsal interosseous ligaments", "cuneometatarsal_interosseous_ligaments", L, "foot", "Interosseous cuneometatarsal ligaments (Lisfranc ligament)", "ligaments cunéo-métatarsiens interosseux (ligament de Lisfranc)", None, "Ligamenta cuneometatarsalia interossea"),
    s("Dorsal metatarsal ligaments", "dorsal_metatarsal_ligaments", L, "foot", "Dorsal metatarsal ligaments", "ligaments métatarsiens dorsaux"),
    s("Plantar metatarsal ligaments", "plantar_metatarsal_ligaments", L, "foot", "Plantar metatarsal ligaments", "ligaments métatarsiens plantaires"),
    s("Metatarsal interosseous ligaments", "metatarsal_interosseous_ligaments", L, "foot", "Interosseous metatarsal ligaments", "ligaments métatarsiens interosseux"),
    s("Deep transverse metatarsal ligament", "deep_transverse_metatarsal_ligament", L, "foot", "Deep transverse metatarsal ligament", "ligament métatarsien transverse profond"),
    s("Collateral metatarsophalangeal ligaments", "collateral_metatarsophalangeal_ligaments", L, "foot", "Collateral ligaments of metatarsophalangeal joints", "ligaments collatéraux métatarso-phalangiens", None, "Ligamenta collateralia articulationum metatarsophalangearum"),
    s("Plantar metatarsophalangeal ligaments", "plantar_metatarsophalangeal_ligaments", L, "foot", "Plantar plates of metatarsophalangeal joints", "plaques plantaires métatarso-phalangiennes", "ligaments plantaires métatarso-phalangiens", "Ligamenta plantaria articulationum metatarsophalangearum"),
    s("Collateral interphalangeal ligaments of foot", "collateral_interphalangeal_ligaments_of_foot", L, "foot", "Collateral ligaments of interphalangeal joints of foot", "ligaments collatéraux interphalangiens des orteils", None, "Ligamenta collateralia articulationum interphalangearum pedis"),
    s("Plantar interphalangeal ligaments", "plantar_interphalangeal_ligaments", L, "foot", "Plantar ligaments of interphalangeal joints of foot", "ligaments plantaires interphalangiens des orteils", None, "Ligamenta plantaria articulationum interphalangearum pedis"),
    s("Intersesamoid ligament", "intersesamoid_ligament", L, "foot", "Intersesamoid ligament", "ligament intersésamoïdien"),
    # Hip
    s("Transverse part of iliofemoral ligament", "transverse_part_of_iliofemoral_ligament", L, "hip", "Iliofemoral ligament, transverse part", "ligament ilio-fémoral, faisceau supérieur", "ligament de Bertin, faisceau supérieur", "Pars transversa ligamenti iliofemoralis"),
    s("Descending part of iliofemoral ligament", "descending_part_of_iliofemoral_ligament", L, "hip", "Iliofemoral ligament, descending part", "ligament ilio-fémoral, faisceau inférieur", "ligament de Bertin, faisceau inférieur", "Pars descendens ligamenti iliofemoralis"),
    s("Ischiofemoral ligament", "ischiofemoral_ligament", L, "hip", "Ischiofemoral ligament", "ligament ischio-fémoral"),
    s("Pubofemoral ligament", "pubofemoral_ligament", L, "hip", "Pubofemoral ligament", "ligament pubo-fémoral"),
    s("Ligament of head of femur", "ligament_of_head_of_femur", L, "hip", "Ligament of head of femur", "ligament de la tête fémorale", "ligament rond"),
    s("Transverse acetabular ligament", "transverse_acetabular_ligament", L, "hip", "Transverse acetabular ligament", "ligament transverse de l'acétabulum"),
    # Pelvis and groin
    s("Iliolumbar ligament", "iliolumbar_ligament", L, "lumbar", "Iliolumbar ligament", "ligament ilio-lombaire"),
    s("Anterior sacro-iliac ligament", "anterior_sacro_iliac_ligament", L, "pelvis", "Anterior sacro-iliac ligament", "ligament sacro-iliaque antérieur"),
    s("Posterior sacro-iliac ligament", "posterior_sacro_iliac_ligament", L, "pelvis", "Posterior sacro-iliac ligament", "ligament sacro-iliaque postérieur"),
    s("Interosseous sacro-iliac ligament", "interosseous_sacro_iliac_ligament", L, "pelvis", "Interosseous sacro-iliac ligament", "ligament sacro-iliaque interosseux"),
    s("Sacrospinous ligament", "sacrospinous_ligament", L, "pelvis", "Sacrospinous ligament", "ligament sacro-épineux", "petit ligament sacro-sciatique"),
    s("Sacrotuberous ligament", "sacrotuberous_ligament", L, "pelvis", "Sacrotuberous ligament", "ligament sacro-tubéral", "grand ligament sacro-sciatique"),
    s("Obturator membrane", "obturator_membrane", L, "pelvis", "Obturator membrane", "membrane obturatrice"),
    s("Superior pubic ligament", "superior_pubic_ligament", L, "pelvis", "Superior pubic ligament", "ligament pubien supérieur"),
    s("Inferior pubic ligament", "inferior_pubic_ligament", L, "pelvis", "Inferior pubic ligament", "ligament pubien inférieur", "ligament arqué du pubis"),
    s("Inguinal ligament", "inguinal_ligament", L, "hip", "Inguinal ligament", "ligament inguinal", "arcade crurale"),
    s("Iliopectineal arch", "iliopectineal_arch", L, "hip", "Iliopectineal arch", "arcade ilio-pectinée", "bandelette ilio-pectinée"),
    # Lumbar spine (cut at the model's top)
    s("Anterior longitudinal ligament", "anterior_longitudinal_ligament", L, "lumbar", "Anterior longitudinal ligament", "ligament longitudinal antérieur", "ligament vertébral commun antérieur"),
    s("Posterior longitudinal ligament", "posterior_longitudinal_ligament", L, "lumbar", "Posterior longitudinal ligament", "ligament longitudinal postérieur", "ligament vertébral commun postérieur"),
    s("Ligamenta flava", "ligamenta_flava", L, "lumbar", "Ligamenta flava", "ligaments jaunes", None, "Ligamenta flava"),
    s("Supraspinous ligament", "supraspinous_ligament", L, "lumbar", "Supraspinous ligament", "ligament supra-épineux", "ligament surépineux"),
    s("Interspinous ligaments", "interspinous_ligaments", L, "lumbar", "Interspinous ligaments", "ligaments interépineux"),
    s("Intertransverse ligaments", "intertransverse_ligaments", L, "lumbar", "Intertransverse ligaments", "ligaments intertransversaires"),
]

CARTILAGES = [
    s("Medial meniscus", "medial_meniscus", C, "knee", "Medial meniscus", "ménisque médial", "ménisque interne"),
    s("Lateral meniscus", "lateral_meniscus", C, "knee", "Lateral meniscus", "ménisque latéral", "ménisque externe"),
    s("Acetabular labrum", "acetabular_labrum", C, "hip", "Acetabular labrum", "labrum de la hanche", "bourrelet acétabulaire"),
    s("Pubic symphysis", "pubic_symphysis", C, "pelvis", "Pubic symphysis", "symphyse pubienne", None, "Symphysis pubica"),
    s("Intervertebral disc L1-L2", "intervertebral_disc_l1_l2", C, "lumbar", "Intervertebral disc L1-L2", "disque L1-L2", "disque intervertébral L1-L2"),
    s("Intervertebral disc L2-L3", "intervertebral_disc_l2_l3", C, "lumbar", "Intervertebral disc L2-L3", "disque L2-L3", "disque intervertébral L2-L3"),
    s("Intervertebral disc L3-L4", "intervertebral_disc_l3_l4", C, "lumbar", "Intervertebral disc L3-L4", "disque L3-L4", "disque intervertébral L3-L4"),
    s("Intervertebral disc L4-L5", "intervertebral_disc_l4_l5", C, "lumbar", "Intervertebral disc L4-L5", "disque L4-L5", "disque intervertébral L4-L5"),
    s("Intervertebral disc L5-S1", "intervertebral_disc_l5_s1", C, "lumbar", "Intervertebral disc L5-S1", "disque L5-S1", "disque intervertébral L5-S1"),
]

FASCIAS = [
    s("Iliotibial tract", "iliotibial_tract", F, "thigh", "Iliotibial tract (IT band)", "bandelette ilio-tibiale", "tractus ilio-tibial (bandelette de Maissiat)"),
    s("Posterior layer of thoracolumbar fascia", "posterior_layer_of_thoracolumbar_fascia", F, "lumbar", "Thoracolumbar fascia, posterior layer", "fascia thoraco-lombaire, lame postérieure", "aponévrose lombaire"),
    s("Middle layer of thoracolumbar fascia", "middle_layer_of_thoracolumbar_fascia", F, "lumbar", "Thoracolumbar fascia, middle layer", "fascia thoraco-lombaire, lame moyenne"),
    s("Anterior layer of thoracolumbar fascia", "anterior_layer_of_thoracolumbar_fascia", F, "lumbar", "Thoracolumbar fascia, anterior layer", "fascia thoraco-lombaire, lame antérieure"),
    s("Linea alba", "linea_alba", F, "core", "Linea alba", "ligne blanche", None, "Linea alba"),
    s("Plantar aponeurosis", "plantar_aponeurosis", F, "foot", "Plantar fascia (plantar aponeurosis)", "aponévrose plantaire", "fascia plantaire"),
    s("Superficial transverse metatarsal ligament", "superficial_transverse_metatarsal_ligament", F, "foot", "Superficial transverse metatarsal ligament", "ligament métatarsien transverse superficiel", "fibres transverses de l'aponévrose plantaire"),
    s("Superior extensor retinaculum of ankle", "superior_extensor_retinaculum_of_ankle", F, "ankle", "Superior extensor retinaculum", "rétinaculum supérieur des extenseurs", "ligament annulaire antérieur du tarse"),
    s("Inferior extensor retinaculum of ankle", "inferior_extensor_retinaculum_of_ankle", F, "ankle", "Inferior extensor retinaculum", "rétinaculum inférieur des extenseurs", "ligament frondiforme"),
    s("Flexor retinaculum of ankle", "flexor_retinaculum_of_ankle", F, "ankle", "Flexor retinaculum of ankle", "rétinaculum des fléchisseurs", "ligament annulaire interne du tarse"),
    s("Superior fibular retinaculum", "superior_fibular_retinaculum", F, "ankle", "Superior fibular (peroneal) retinaculum", "rétinaculum supérieur des fibulaires", "rétinaculum des péroniers"),
    s("Inferior fibular retinaculum", "inferior_fibular_retinaculum", F, "ankle", "Inferior fibular (peroneal) retinaculum", "rétinaculum inférieur des fibulaires", "rétinaculum des péroniers"),
    s("Medial patellar retinaculum", "medial_patellar_retinaculum", F, "knee", "Medial patellar retinaculum", "aileron rotulien médial", "rétinaculum patellaire médial"),
    s("Lateral patellar retinaculum", "lateral_patellar_retinaculum", F, "knee", "Lateral patellar retinaculum", "aileron rotulien latéral", "rétinaculum patellaire latéral"),
]

BURSAE = [
    s("(Iliopectineal bursa)", "iliopectineal_bursa", U, "hip", "Iliopectineal (iliopsoas) bursa", "bourse ilio-pectinée", "bourse du psoas", "Bursa iliopectinea"),
    s("Subtendinous bursa of iliacus muscle", "subtendinous_bursa_of_iliacus", U, "hip", "Subtendinous bursa of iliacus", "bourse sous-tendineuse de l'iliaque"),
    s("Bursa of piriformis muscle", "bursa_of_piriformis", U, "hip", "Bursa of piriformis", "bourse du piriforme"),
    s("Sciatic bursa of obturator internus", "sciatic_bursa_of_obturator_internus", U, "hip", "Sciatic bursa of obturator internus", "bourse ischiatique de l'obturateur interne"),
    s("Subtendinous bursa of obturator internus", "subtendinous_bursa_of_obturator_internus", U, "hip", "Subtendinous bursa of obturator internus", "bourse sous-tendineuse de l'obturateur interne"),
    s("Trochanteric bursa of gluteus maximus muscle", "trochanteric_bursa_of_gluteus_maximus", U, "hip", "Trochanteric bursa of gluteus maximus", "bourse trochantérienne du grand fessier", "bourse trochantérienne"),
    s("Trochanteric bursa of gluteus medius muscle", "trochanteric_bursa_of_gluteus_medius", U, "hip", "Trochanteric bursa of gluteus medius", "bourse trochantérienne du moyen fessier", None, "Bursa trochanterica musculi glutei medii"),
    s("Trochanteric bursa of gluteus minimus muscle", "trochanteric_bursa_of_gluteus_minimus", U, "hip", "Trochanteric bursa of gluteus minimus", "bourse trochantérienne du petit fessier"),
    s("Subcutaneous trochanteric bursa", "subcutaneous_trochanteric_bursa", U, "hip", "Subcutaneous trochanteric bursa", "bourse sous-cutanée trochantérienne"),
    s("Sciatic bursa of gluteus maximus muscle", "sciatic_bursa_of_gluteus_maximus", U, "hip", "Ischial bursa of gluteus maximus", "bourse ischiatique du grand fessier"),
    s("Intermuscular gluteal bursae", "intermuscular_gluteal_bursae", U, "hip", "Intermuscular gluteal bursae", "bourses intermusculaires des fessiers"),
    s("Superior bursa of biceps femoris muscle", "superior_bursa_of_biceps_femoris", U, "hip", "Superior bursa of biceps femoris", "bourse supérieure du biceps fémoral"),
    s("Suprapatellar bursa", "suprapatellar_bursa", U, "knee", "Suprapatellar bursa", "bourse suprapatellaire", "cul-de-sac sous-quadricipital"),
    s("Subcutaneous prepatellar bursa", "subcutaneous_prepatellar_bursa", U, "knee", "Subcutaneous prepatellar bursa", "bourse prépatellaire sous-cutanée", "bourse prérotulienne"),
    s("Subfacial prepatellar bursa", "subfascial_prepatellar_bursa", U, "knee", "Subfascial prepatellar bursa", "bourse prépatellaire sous-fasciale", "bourse prérotulienne", "Bursa subfascialis prepatellaris"),
    s("Subtendinous prepatellar bursa", "subtendinous_prepatellar_bursa", U, "knee", "Subtendinous prepatellar bursa", "bourse prépatellaire sous-tendineuse", "bourse prérotulienne"),
    s("Deep infrapatellar bursa", "deep_infrapatellar_bursa", U, "knee", "Deep infrapatellar bursa", "bourse infrapatellaire profonde", "bourse sous-rotulienne profonde"),
    s("Subcutaneous infrapatellar bursa", "subcutaneous_infrapatellar_bursa", U, "knee", "Subcutaneous infrapatellar bursa", "bourse infrapatellaire sous-cutanée", "bourse sous-rotulienne superficielle"),
    s("Subcutaneous bursa of tuberosity of tibia", "subcutaneous_bursa_of_tuberosity_of_tibia", U, "knee", "Subcutaneous bursa of tibial tuberosity", "bourse sous-cutanée de la tubérosité tibiale"),
    s("Medial subtendinous bursa of gastrocnemius muscle", "medial_subtendinous_bursa_of_gastrocnemius", U, "knee", "Medial subtendinous bursa of gastrocnemius", "bourse sous-tendineuse du gastrocnémien médial"),
    s("Lateral subtendinous bursa of gastrocnemius muscle", "lateral_subtendinous_bursa_of_gastrocnemius", U, "knee", "Lateral subtendinous bursa of gastrocnemius", "bourse sous-tendineuse du gastrocnémien latéral"),
    s("Semimembranosus bursa", "semimembranosus_bursa", U, "knee", "Semimembranosus bursa", "bourse du semi-membraneux", "bourse du kyste poplité (Baker)"),
    s("Inferior subtendinous bursa of biceps femoris muscle", "inferior_subtendinous_bursa_of_biceps_femoris", U, "knee", "Inferior subtendinous bursa of biceps femoris", "bourse sous-tendineuse inférieure du biceps fémoral"),
    s("Subtendinous bursa of sartorius muscle", "subtendinous_bursa_of_sartorius", U, "knee", "Subtendinous bursa of sartorius", "bourse sous-tendineuse du sartorius"),
    s("Anserine bursa", "anserine_bursa", U, "knee", "Pes anserinus bursa", "bourse de la patte d'oie", "bourse ansérine"),
    s("Subcutaneous bursa of medial malleolus", "subcutaneous_bursa_of_medial_malleolus", U, "ankle", "Subcutaneous bursa of medial malleolus", "bourse sous-cutanée de la malléole médiale"),
    s("Subcutaneous bursa of lateral malleolus", "subcutaneous_bursa_of_lateral_malleolus", U, "ankle", "Subcutaneous bursa of lateral malleolus", "bourse sous-cutanée de la malléole latérale"),
    s("Subtendinous calcaneal bursa", "subtendinous_calcaneal_bursa", U, "ankle", "Retrocalcaneal bursa (subtendinous bursa of calcaneal tendon)", "bourse rétro-calcanéenne", "bourse sous-tendineuse du tendon d'Achille"),
    s("Subcutaneous calcaneal bursa", "subcutaneous_calcaneal_bursa", U, "ankle", "Subcutaneous calcaneal bursa", "bourse sous-cutanée calcanéenne", "bourse pré-achilléenne"),
    s("Subtendinous bursa of tibialis anterior", "subtendinous_bursa_of_tibialis_anterior", U, "ankle", "Subtendinous bursa of tibialis anterior", "bourse sous-tendineuse du tibial antérieur"),
    # Synovial tendon sheaths: the bursa layer, as synovial structures
    s("Tendon sheath of tibialis anterior", "tendon_sheath_of_tibialis_anterior", U, "ankle", "Tendon sheath of tibialis anterior", "gaine synoviale du tibial antérieur", None, "Vagina tendinis musculi tibialis anterioris"),
    s("Tendon sheath of extensor hallucis longus", "tendon_sheath_of_extensor_hallucis_longus", U, "ankle", "Tendon sheath of extensor hallucis longus", "gaine synoviale du long extenseur de l'hallux", None, "Vagina tendinis musculi extensoris hallucis longi"),
    s("Tendon sheath of extensor digitorum longus", "tendon_sheath_of_extensor_digitorum_longus", U, "ankle", "Tendon sheath of extensor digitorum longus", "gaine synoviale du long extenseur des orteils", None, "Vagina tendinum musculi extensoris digitorum longi"),
    s("Tendon sheath of tibialis posterior muscle", "tendon_sheath_of_tibialis_posterior", U, "ankle", "Tendon sheath of tibialis posterior", "gaine synoviale du tibial postérieur", None, "Vagina tendinis musculi tibialis posterioris"),
    s("Tendon sheath of flexor digitorum longus", "tendon_sheath_of_flexor_digitorum_longus", U, "ankle", "Tendon sheath of flexor digitorum longus", "gaine synoviale du long fléchisseur des orteils", None, "Vagina tendinum musculi flexoris digitorum longi"),
    s("Tendon sheath of flexor hallucis longus", "tendon_sheath_of_flexor_hallucis_longus", U, "ankle", "Tendon sheath of flexor hallucis longus", "gaine synoviale du long fléchisseur de l'hallux", None, "Vagina tendinis musculi flexoris hallucis longi"),
    s("Common tendon sheath of fibularis muscles", "common_tendon_sheath_of_fibularis", U, "ankle", "Common tendon sheath of fibulares (peronei)", "gaine synoviale commune des fibulaires", "gaine des péroniers", "Vagina communis tendinum musculorum fibularium"),
    s("Plantar tendon sheath of fibularis longus muscle", "plantar_tendon_sheath_of_fibularis_longus", U, "foot", "Plantar tendon sheath of fibularis longus", "gaine synoviale plantaire du long fibulaire", None, "Vagina plantaris tendinis musculi fibularis longi"),
]

FAT_PADS = [
    s("Infrapatellar fat pad", "infrapatellar_fat_pad", P, "knee", "Infrapatellar fat pad (Hoffa's fat pad)", "graisse de Hoffa", "corps adipeux infrapatellaire"),
]

# Everything taken whole from a source object
WHOLE = TENDONS + BONES + LIGAMENTS + CARTILAGES + FASCIAS + BURSAE + FAT_PADS

# The other French term of a split tendon, where a physio has one
TENDON_ALT = {
    "sartorius_distal_tendon": "patte d'oie (sartorius)",
    "gracilis_distal_tendon": "patte d'oie (gracile)",
    "semitendinosus_distal_tendon": "patte d'oie (semi-tendineux)",
    "long_head_of_biceps_femoris_proximal_tendon": "tendon proximal des ischio-jambiers",
    "semitendinosus_proximal_tendon": "tendon proximal des ischio-jambiers",
    "semimembranosus_proximal_tendon": "tendon proximal des ischio-jambiers",
    "adductor_longus_proximal_tendon": "tendon proximal des adducteurs",
    "gracilis_proximal_tendon": "tendon proximal des adducteurs",
    "rectus_femoris_proximal_tendon": "tendon proximal du droit antérieur",
    "gluteus_medius_distal_tendon": "tendon du moyen fessier (trochanter)",
    "iliacus_distal_tendon": "tendon du psoas-iliaque",
    "psoas_major_distal_tendon": "tendon du psoas",
    "popliteus_proximal_tendon": "tendon du poplité (condyle latéral)",
    "tibialis_anterior_distal_tendon": "tendon du jambier antérieur",
    "tibialis_posterior_distal_tendon": "tendon du jambier postérieur",
    "fibularis_longus_distal_tendon": "tendon du long péronier latéral",
    "fibularis_brevis_distal_tendon": "tendon du court péronier latéral",
    "fibularis_tertius_distal_tendon": "tendon du péronier antérieur",
    "extensor_digitorum_longus_distal_tendon": "tendon de l'extenseur commun des orteils",
    "extensor_hallucis_longus_distal_tendon": "tendon de l'extenseur propre du gros orteil",
    "flexor_digitorum_longus_distal_tendon": "tendon du fléchisseur commun des orteils",
    "flexor_hallucis_longus_distal_tendon": "tendon du long fléchisseur propre du gros orteil",
    "plantaris_distal_tendon": "tendon du plantaire grêle",
}


# ---------------------------------------------------------------------------------------------
# The upper body: the back, the thorax, the shoulders, the arms, the neck and the head

# A muscle of the upper body. `ends` names the tendons split from it: an end's region for a tendon
# of its own ({"proximal": "shoulder"}), or ("common", id) for one several muscles share (the
# triceps' three heads, the epicondyle's extensors); `drop` the ends whose tendon faces are left
# out. `axis` is how an end is told: "z", proximal up (the arm hangs), or "x", proximal near the
# midline (the pectoralis major and the infraspinatus run outward to the humerus). `clear_over`
# names a source whose place the muscle leaves: its faces over it (within its width, under its top)
# are left out
def mu(source, id, region, english, french, alt=None, latin=None, de=None, gen=None, axis="z", ends=None, names=None, drop=None, clear_over=None):
    e = dict(source=source, id=id, kind="muscle", region=region, english=english, french=french,
             french_alt=alt, latin=latin, de=de, gen=gen, axis=axis, ends=ends or {}, drop=drop or set(), upper=True)
    if names:
        e["names"] = names
    if clear_over:
        e["clear_over"] = clear_over
    return e

UPPER_MUSCLES = [
    # Back. Z-Anatomy names the trapezius' upper fibres "ascending" and its lower ones "descending",
    # the other way round from Terminologia Anatomica (pars descendens is the upper part): the ids
    # and names here follow the anatomy, each from the object that is at its place
    mu("Ascending part of trapezius muscle", "trapezius_descending_part", "upper_back", "Trapezius, descending part (upper trapezius)", "trapèze supérieur", "trapèze, faisceau supérieur", "Pars descendens musculi trapezii"),
    mu("Transverse part of trapezius muscle", "trapezius_transverse_part", "upper_back", "Trapezius, transverse part (middle trapezius)", "trapèze moyen", "trapèze, faisceau moyen", "Pars transversa musculi trapezii"),
    mu("Descending part of trapezius muscle", "trapezius_ascending_part", "upper_back", "Trapezius, ascending part (lower trapezius)", "trapèze inférieur", "trapèze, faisceau inférieur", "Pars ascendens musculi trapezii"),
    mu("Latissimus dorsi muscle", "latissimus_dorsi", "upper_back", "Latissimus dorsi", "grand dorsal", None, "Musculus latissimus dorsi", de="du grand dorsal", gen="musculi latissimi dorsi", axis="x", ends={"distal": "shoulder"}, drop={"proximal"}, clear_over="Posterior layer of thoracolumbar fascia"),
    mu("Rhomboid major muscle", "rhomboid_major", "upper_back", "Rhomboid major", "grand rhomboïde", "rhomboïde", "Musculus rhomboideus major"),
    mu("Rhomboid minor muscle", "rhomboid_minor", "upper_back", "Rhomboid minor", "petit rhomboïde", "rhomboïde", "Musculus rhomboideus minor"),
    mu("Levator scapulae", "levator_scapulae", "neck", "Levator scapulae", "élévateur de la scapula", "angulaire de l'omoplate", "Musculus levator scapulae"),
    mu("Iliocostalis thoracis muscle", "iliocostalis_thoracis", "upper_back", "Iliocostalis thoracis (erector spinae)", "ilio-costal du thorax (érecteur du rachis)", "paravertébraux dorsaux", "Musculus iliocostalis thoracis"),
    mu("Iliocostalis colli muscle", "iliocostalis_cervicis", "neck", "Iliocostalis cervicis (erector spinae)", "ilio-costal du cou (érecteur du rachis)", None, "Musculus iliocostalis cervicis",
       names={".l": "Iliocostalis colli muscle", ".r": "Iliocostalis colli muscle.r"}),
    mu("Longissimus colli muscle", "longissimus_cervicis", "neck", "Longissimus cervicis (erector spinae)", "longissimus du cou (érecteur du rachis)", "transversaire du cou", "Musculus longissimus cervicis"),
    mu("Longissimus capitis muscle", "longissimus_capitis", "neck", "Longissimus capitis (erector spinae)", "longissimus de la tête (érecteur du rachis)", "petit complexus", "Musculus longissimus capitis"),
    mu("Spinalis thoracis muscle", "spinalis_thoracis", "upper_back", "Spinalis thoracis (erector spinae)", "épineux du thorax (érecteur du rachis)", "épi-épineux du dos", "Musculus spinalis thoracis"),
    mu("Spinalis colli muscle", "spinalis_cervicis", "neck", "Spinalis cervicis (erector spinae)", "épineux du cou (érecteur du rachis)", None, "Musculus spinalis cervicis"),
    mu("Spinalis capitis muscle", "spinalis_capitis", "neck", "Spinalis capitis (erector spinae)", "épineux de la tête (érecteur du rachis)", None, "Musculus spinalis capitis"),
    mu("Semispinalis thoracis muscle", "semispinalis_thoracis", "upper_back", "Semispinalis thoracis", "semi-épineux du thorax", "demi-épineux du dos", "Musculus semispinalis thoracis"),
    mu("Semispinalis colli muscle", "semispinalis_cervicis", "neck", "Semispinalis cervicis", "semi-épineux du cou", "demi-épineux de la nuque", "Musculus semispinalis cervicis"),
    mu("Multifidus thoracis muscle", "multifidus_thoracis", "upper_back", "Multifidus thoracis", "multifide du thorax", "transversaire épineux", "Musculus multifidus thoracis"),
    mu("Multifidus colli muscle", "multifidus_cervicis", "neck", "Multifidus cervicis", "multifide du cou", "transversaire épineux", "Musculus multifidus cervicis"),
    mu("Splenius capitis muscle", "splenius_capitis", "neck", "Splenius capitis", "splénius de la tête", None, "Musculus splenius capitis"),
    mu("Splenius colli muscle", "splenius_cervicis", "neck", "Splenius cervicis", "splénius du cou", None, "Musculus splenius cervicis"),
    mu("Rectus posterior major capitis muscle", "rectus_capitis_posterior_major", "neck", "Rectus capitis posterior major (suboccipital)", "grand droit postérieur de la tête (sous-occipital)", None, "Musculus rectus capitis posterior major"),
    mu("Rectus posterior minor capitis muscle", "rectus_capitis_posterior_minor", "neck", "Rectus capitis posterior minor (suboccipital)", "petit droit postérieur de la tête (sous-occipital)", None, "Musculus rectus capitis posterior minor"),
    mu("Obliquus superior capitis muscle", "obliquus_capitis_superior", "neck", "Obliquus capitis superior (suboccipital)", "oblique supérieur de la tête (sous-occipital)", "petit oblique de la tête", "Musculus obliquus capitis superior"),
    mu("Obliquus inferior capitis muscle", "obliquus_capitis_inferior", "neck", "Obliquus capitis inferior (suboccipital)", "oblique inférieur de la tête (sous-occipital)", "grand oblique de la tête", "Musculus obliquus capitis inferior"),
    # Thorax
    mu("Clavicular head of pectoralis major muscle", "pectoralis_major_clavicular_head", "chest", "Pectoralis major, clavicular head", "grand pectoral, chef claviculaire", "grand pectoral, faisceau supérieur", "Pars clavicularis musculi pectoralis majoris", axis="x", ends={"distal": ("common", "pectoralis_major_tendon")}),
    mu("Sternocostal head of pectoralis major muscle", "pectoralis_major_sternocostal_head", "chest", "Pectoralis major, sternocostal head", "grand pectoral, chef sterno-costal", "grand pectoral, faisceau moyen", "Pars sternocostalis musculi pectoralis majoris", axis="x", ends={"distal": ("common", "pectoralis_major_tendon")}),
    mu("(Abdominal part of pectoralis major muscle)", "pectoralis_major_abdominal_part", "chest", "Pectoralis major, abdominal part", "grand pectoral, partie abdominale", "grand pectoral, faisceau inférieur", "Pars abdominalis musculi pectoralis majoris", axis="x", ends={"distal": ("common", "pectoralis_major_tendon")}),
    mu("Pectoralis minor muscle", "pectoralis_minor", "chest", "Pectoralis minor", "petit pectoral", None, "Musculus pectoralis minor"),
    mu("Serratus anterior muscle", "serratus_anterior", "chest", "Serratus anterior", "dentelé antérieur", "grand dentelé", "Musculus serratus anterior"),
    mu("Subclavius muscle", "subclavius", "chest", "Subclavius", "subclavier", "sous-clavier", "Musculus subclavius"),
    mu("External intercostal muscles", "external_intercostals", "chest", "External intercostals", "intercostaux externes", None, "Musculi intercostales externi"),
    mu("Internal intercostal muscles", "internal_intercostals", "chest", "Internal intercostals", "intercostaux internes", None, "Musculi intercostales interni"),
    # Shoulder
    mu("Clavicular part of deltoid muscle", "deltoid_clavicular_part", "shoulder", "Deltoid, clavicular part (anterior deltoid)", "deltoïde antérieur", "deltoïde, faisceau claviculaire", "Pars clavicularis musculi deltoidei"),
    mu("Acromial part of deltoid muscle", "deltoid_acromial_part", "shoulder", "Deltoid, acromial part (middle deltoid)", "deltoïde moyen", "deltoïde, faisceau acromial", "Pars acromialis musculi deltoidei"),
    mu("Scapular spinal part of deltoid muscle", "deltoid_spinal_part", "shoulder", "Deltoid, spinal part (posterior deltoid)", "deltoïde postérieur", "deltoïde, faisceau spinal", "Pars spinalis musculi deltoidei"),
    mu("Supraspinatus muscle", "supraspinatus", "shoulder", "Supraspinatus (rotator cuff)", "supra-épineux (coiffe des rotateurs)", "sus-épineux", "Musculus supraspinatus", "du supra-épineux", "musculi supraspinati", axis="x"),
    mu("Infraspinatus muscle", "infraspinatus", "shoulder", "Infraspinatus (rotator cuff)", "infra-épineux (coiffe des rotateurs)", "sous-épineux", "Musculus infraspinatus", "de l'infra-épineux", "musculi infraspinati", axis="x", ends={"distal": "shoulder"}),
    mu("Teres minor muscle", "teres_minor", "shoulder", "Teres minor (rotator cuff)", "petit rond (coiffe des rotateurs)", None, "Musculus teres minor", "du petit rond", "musculi teretis minoris", axis="x"),
    mu("Subscapularis muscle", "subscapularis", "shoulder", "Subscapularis (rotator cuff)", "subscapulaire (coiffe des rotateurs)", "sous-scapulaire", "Musculus subscapularis", "du subscapulaire", "musculi subscapularis", axis="x"),
    mu("Teres major muscle", "teres_major", "shoulder", "Teres major", "grand rond", None, "Musculus teres major", "du grand rond", "musculi teretis majoris", axis="x"),
    # Arm
    mu("Long head of biceps brachii", "long_head_of_biceps_brachii", "arm", "Biceps brachii, long head", "biceps brachial, chef long", "longue portion du biceps", "Caput longum musculi bicipitis brachii", "du chef long du biceps brachial", "capitis longi musculi bicipitis brachii", ends={"proximal": "shoulder", "distal": ("common", "biceps_brachii_distal_tendon")}),
    mu("Short head of biceps brachii", "short_head_of_biceps_brachii", "arm", "Biceps brachii, short head", "biceps brachial, chef court", "courte portion du biceps", "Caput breve musculi bicipitis brachii", "du chef court du biceps brachial", "capitis brevis musculi bicipitis brachii", ends={"proximal": "shoulder", "distal": ("common", "biceps_brachii_distal_tendon")}),
    mu("Brachialis muscle", "brachialis", "arm", "Brachialis", "brachial", "brachial antérieur", "Musculus brachialis", "du brachial", "musculi brachialis", ends={"distal": "elbow"}),
    mu("Coracobrachialis muscle", "coracobrachialis", "arm", "Coracobrachialis", "coraco-brachial", None, "Musculus coracobrachialis", "du coraco-brachial", "musculi coracobrachialis"),
    mu("Long head of triceps brachii", "long_head_of_triceps_brachii", "arm", "Triceps brachii, long head", "triceps brachial, chef long", "longue portion du triceps", "Caput longum musculi tricipitis brachii", "du chef long du triceps brachial", "capitis longi musculi tricipitis brachii", ends={"proximal": "shoulder", "distal": ("common", "triceps_brachii_tendon")}),
    mu("Lateral head of triceps brachii", "lateral_head_of_triceps_brachii", "arm", "Triceps brachii, lateral head", "triceps brachial, chef latéral", "vaste externe du triceps", "Caput laterale musculi tricipitis brachii", "du chef latéral du triceps brachial", "capitis lateralis musculi tricipitis brachii", ends={"distal": ("common", "triceps_brachii_tendon")}),
    mu("Medial head of triceps brachii", "medial_head_of_triceps_brachii", "arm", "Triceps brachii, medial head", "triceps brachial, chef médial", "vaste interne du triceps", "Caput mediale musculi tricipitis brachii", "du chef médial du triceps brachial", "capitis medialis musculi tricipitis brachii", ends={"distal": ("common", "triceps_brachii_tendon")}),
    # Forearm, the back
    mu("Anconeus muscle", "anconeus", "elbow", "Anconeus", "anconé", None, "Musculus anconeus", "de l'anconé", "musculi anconei"),
    mu("Brachioradialis muscle", "brachioradialis", "forearm", "Brachioradialis", "brachio-radial", "long supinateur", "Musculus brachioradialis", "du brachio-radial", "musculi brachioradialis", ends={"distal": "wrist"}),
    mu("Extensor carpi radialis longus", "extensor_carpi_radialis_longus", "forearm", "Extensor carpi radialis longus", "long extenseur radial du carpe", "premier radial", "Musculus extensor carpi radialis longus", "du long extenseur radial du carpe", "musculi extensoris carpi radialis longi", ends={"distal": "wrist"}),
    mu("Extensor carpi radialis brevis", "extensor_carpi_radialis_brevis", "forearm", "Extensor carpi radialis brevis", "court extenseur radial du carpe", "deuxième radial", "Musculus extensor carpi radialis brevis", "du court extenseur radial du carpe", "musculi extensoris carpi radialis brevis", ends={"proximal": ("common", "common_extensor_tendon"), "distal": "wrist"}),
    mu("Extensor digitorum", "extensor_digitorum", "forearm", "Extensor digitorum", "extenseur des doigts", "extenseur commun des doigts", "Musculus extensor digitorum", "de l'extenseur des doigts", "musculi extensoris digitorum", ends={"proximal": ("common", "common_extensor_tendon"), "distal": "hand"}),
    mu("Extensor digiti minimi", "extensor_digiti_minimi", "forearm", "Extensor digiti minimi", "extenseur du petit doigt", "extenseur propre du 5e doigt", "Musculus extensor digiti minimi", "de l'extenseur du petit doigt", "musculi extensoris digiti minimi", ends={"proximal": ("common", "common_extensor_tendon"), "distal": "hand"}),
    mu("Humeral head of extensor carpi ulnaris", "extensor_carpi_ulnaris_humeral_head", "forearm", "Extensor carpi ulnaris, humeral head", "extenseur ulnaire du carpe, chef huméral", "cubital postérieur", "Caput humerale musculi extensoris carpi ulnaris", "de l'extenseur ulnaire du carpe", "musculi extensoris carpi ulnaris", ends={"proximal": ("common", "common_extensor_tendon"), "distal": ("common", "extensor_carpi_ulnaris_distal_tendon")}),
    mu("Ulnar head of extensor carpi ulnaris", "extensor_carpi_ulnaris_ulnar_head", "forearm", "Extensor carpi ulnaris, ulnar head", "extenseur ulnaire du carpe, chef ulnaire", "cubital postérieur", "Caput ulnare musculi extensoris carpi ulnaris", "de l'extenseur ulnaire du carpe", "musculi extensoris carpi ulnaris", ends={"distal": ("common", "extensor_carpi_ulnaris_distal_tendon")}),
    mu("Supinator", "supinator", "forearm", "Supinator", "supinateur", "court supinateur", "Musculus supinator", "du supinateur", "musculi supinatoris"),
    mu("Abductor pollicis longus", "abductor_pollicis_longus", "forearm", "Abductor pollicis longus", "long abducteur du pouce", None, "Musculus abductor pollicis longus", "du long abducteur du pouce", "musculi abductoris pollicis longi", ends={"distal": "wrist"}),
    mu("Extensor pollicis brevis", "extensor_pollicis_brevis", "forearm", "Extensor pollicis brevis", "court extenseur du pouce", None, "Musculus extensor pollicis brevis", "du court extenseur du pouce", "musculi extensoris pollicis brevis", ends={"distal": "wrist"}),
    mu("Extensor pollicis longus", "extensor_pollicis_longus", "forearm", "Extensor pollicis longus", "long extenseur du pouce", None, "Musculus extensor pollicis longus", "du long extenseur du pouce", "musculi extensoris pollicis longi", ends={"distal": "wrist"}),
    mu("Extensor indicis", "extensor_indicis", "forearm", "Extensor indicis", "extenseur de l'index", "extenseur propre de l'index", "Musculus extensor indicis", "de l'extenseur de l'index", "musculi extensoris indicis", ends={"distal": "hand"}),
    # Forearm, the front
    mu("Superficial head of pronator teres", "pronator_teres_humeral_head", "forearm", "Pronator teres, humeral head", "rond pronateur, chef huméral", "rond pronateur", "Caput humerale musculi pronatoris teretis", "du rond pronateur", "musculi pronatoris teretis", ends={"proximal": ("common", "common_flexor_tendon")}),
    mu("Deep head of pronator teres", "pronator_teres_ulnar_head", "forearm", "Pronator teres, ulnar head", "rond pronateur, chef ulnaire", "rond pronateur", "Caput ulnare musculi pronatoris teretis", "du rond pronateur", "musculi pronatoris teretis"),
    mu("Flexor carpi radialis", "flexor_carpi_radialis", "forearm", "Flexor carpi radialis", "fléchisseur radial du carpe", "grand palmaire", "Musculus flexor carpi radialis", "du fléchisseur radial du carpe", "musculi flexoris carpi radialis", ends={"proximal": ("common", "common_flexor_tendon"), "distal": "wrist"}),
    mu("Palmaris longus muscle", "palmaris_longus", "forearm", "Palmaris longus", "long palmaire", "petit palmaire", "Musculus palmaris longus", "du long palmaire", "musculi palmaris longi", ends={"proximal": ("common", "common_flexor_tendon"), "distal": "wrist"}),
    mu("Humeral head of flexor carpi ulnaris", "flexor_carpi_ulnaris_humeral_head", "forearm", "Flexor carpi ulnaris, humeral head", "fléchisseur ulnaire du carpe, chef huméral", "cubital antérieur", "Caput humerale musculi flexoris carpi ulnaris", "du fléchisseur ulnaire du carpe", "musculi flexoris carpi ulnaris", ends={"proximal": ("common", "common_flexor_tendon"), "distal": ("common", "flexor_carpi_ulnaris_distal_tendon")}),
    mu("Ulnar head of flexor carpi ulnaris", "flexor_carpi_ulnaris_ulnar_head", "forearm", "Flexor carpi ulnaris, ulnar head", "fléchisseur ulnaire du carpe, chef ulnaire", "cubital antérieur", "Caput ulnare musculi flexoris carpi ulnaris", "du fléchisseur ulnaire du carpe", "musculi flexoris carpi ulnaris", ends={"distal": ("common", "flexor_carpi_ulnaris_distal_tendon")}),
    mu("Humero-ulnar head of flexor digitorum superficialis", "flexor_digitorum_superficialis_humero_ulnar_head", "forearm", "Flexor digitorum superficialis, humero-ulnar head", "fléchisseur superficiel des doigts, chef huméro-ulnaire", "fléchisseur commun superficiel", "Caput humeroulnare musculi flexoris digitorum superficialis", "du fléchisseur superficiel des doigts", "musculi flexoris digitorum superficialis", ends={"proximal": ("common", "common_flexor_tendon"), "distal": ("common", "flexor_digitorum_superficialis_distal_tendon")}),
    mu("Radial head of flexor digitorum superficialis", "flexor_digitorum_superficialis_radial_head", "forearm", "Flexor digitorum superficialis, radial head", "fléchisseur superficiel des doigts, chef radial", "fléchisseur commun superficiel", "Caput radiale musculi flexoris digitorum superficialis", "du fléchisseur superficiel des doigts", "musculi flexoris digitorum superficialis", ends={"distal": ("common", "flexor_digitorum_superficialis_distal_tendon")}),
    mu("Flexor digitorum profundus", "flexor_digitorum_profundus", "forearm", "Flexor digitorum profundus", "fléchisseur profond des doigts", "fléchisseur commun profond", "Musculus flexor digitorum profundus", "du fléchisseur profond des doigts", "musculi flexoris digitorum profundi", ends={"distal": "hand"}),
    mu("Flexor pollicis longus", "flexor_pollicis_longus", "forearm", "Flexor pollicis longus", "long fléchisseur du pouce", "long fléchisseur propre du pouce", "Musculus flexor pollicis longus", "du long fléchisseur du pouce", "musculi flexoris pollicis longi", ends={"distal": "hand"}),
    mu("Pronator quadratus", "pronator_quadratus", "forearm", "Pronator quadratus", "carré pronateur", None, "Musculus pronator quadratus"),
    # Hand
    mu("Abductor digiti minimi of hand", "abductor_digiti_minimi_of_hand", "hand", "Abductor digiti minimi of hand", "abducteur du petit doigt", "abducteur du 5e doigt", "Musculus abductor digiti minimi manus"),
    mu("Abductor pollicis brevis", "abductor_pollicis_brevis", "hand", "Abductor pollicis brevis", "court abducteur du pouce", None, "Musculus abductor pollicis brevis"),
    mu("Superficial head of flexor pollicis brevis", "superficial_head_of_flexor_pollicis_brevis", "hand", "Flexor pollicis brevis, superficial head", "court fléchisseur du pouce, chef superficiel", None, "Caput superficiale musculi flexoris pollicis brevis"),
    mu("Deep head of flexor pollicis brevis", "deep_head_of_flexor_pollicis_brevis", "hand", "Flexor pollicis brevis, deep head", "court fléchisseur du pouce, chef profond", None, "Caput profundum musculi flexoris pollicis brevis"),
    mu("Opponens pollicis muscle", "opponens_pollicis", "hand", "Opponens pollicis", "opposant du pouce", None, "Musculus opponens pollicis"),
    mu("Oblique head of adductor pollicis", "oblique_head_of_adductor_pollicis", "hand", "Adductor pollicis, oblique head", "adducteur du pouce, chef oblique", None, "Caput obliquum musculi adductoris pollicis"),
    mu("Transverse head of adductor pollicis", "transverse_head_of_adductor_pollicis", "hand", "Adductor pollicis, transverse head", "adducteur du pouce, chef transverse", None, "Caput transversum musculi adductoris pollicis"),
    mu("Flexor digiti minimi of hand", "flexor_digiti_minimi_of_hand", "hand", "Flexor digiti minimi brevis of hand", "court fléchisseur du petit doigt", None, "Musculus flexor digiti minimi brevis manus"),
    mu("Opponens digiti minimi muscle of hand", "opponens_digiti_minimi_of_hand", "hand", "Opponens digiti minimi of hand", "opposant du petit doigt", None, "Musculus opponens digiti minimi manus"),
    mu("Lumbrical muscles of hand", "lumbrical_of_hand", "hand", "Lumbricals of hand", "lombricaux de la main", None, "Musculi lumbricales manus"),
    mu("Dorsal interossei muscles of hand", "dorsal_interossei_of_hand", "hand", "Dorsal interossei of hand", "interosseux dorsaux de la main", None, "Musculi interossei dorsales manus"),
    mu("Palmar interossei muscles", "palmar_interossei", "hand", "Palmar interossei", "interosseux palmaires", None, "Musculi interossei palmares"),
    # Neck
    mu("Sternocleidomastoid muscle", "sternocleidomastoid", "neck", "Sternocleidomastoid", "sterno-cléido-mastoïdien", "SCM", "Musculus sternocleidomastoideus"),
    mu("Scalenus anterior muscle", "scalenus_anterior", "neck", "Scalenus anterior", "scalène antérieur", None, "Musculus scalenus anterior"),
    mu("Scalenus medius muscle", "scalenus_medius", "neck", "Scalenus medius", "scalène moyen", None, "Musculus scalenus medius"),
    mu("Scalenus posterior muscle", "scalenus_posterior", "neck", "Scalenus posterior", "scalène postérieur", None, "Musculus scalenus posterior"),
    mu("Longus colli muscle", "longus_colli", "neck", "Longus colli", "long du cou", None, "Musculus longus colli"),
    mu("Longus capitis muscle", "longus_capitis", "neck", "Longus capitis", "long de la tête", "grand droit antérieur de la tête", "Musculus longus capitis"),
    mu("Omohyoid muscle", "omohyoid", "neck", "Omohyoid", "omo-hyoïdien", None, "Musculus omohyoideus"),
    mu("Sternohyoid muscle", "sternohyoid", "neck", "Sternohyoid", "sterno-hyoïdien", "sterno-cléido-hyoïdien", "Musculus sternohyoideus"),
    mu("Sternothyroid muscle", "sternothyroid", "neck", "Sternothyroid", "sterno-thyroïdien", None, "Musculus sternothyroideus"),
    mu("Thyrohyoid muscle", "thyrohyoid", "neck", "Thyrohyoid", "thyro-hyoïdien", None, "Musculus thyrohyoideus"),
    mu("Anterior belly of digastric muscle", "anterior_belly_of_digastric", "neck", "Digastric, anterior belly", "digastrique, ventre antérieur", None, "Venter anterior musculi digastrici"),
    mu("Posterior belly of digastric muscle", "posterior_belly_of_digastric", "neck", "Digastric, posterior belly", "digastrique, ventre postérieur", None, "Venter posterior musculi digastrici"),
    mu("Mylohyoid muscle", "mylohyoid", "neck", "Mylohyoid", "mylo-hyoïdien", None, "Musculus mylohyoideus"),
    mu("Geniohyoid muscle", "geniohyoid", "neck", "Geniohyoid", "génio-hyoïdien", None, "Musculus geniohyoideus"),
    mu("Stylohyoid muscle", "stylohyoid", "neck", "Stylohyoid", "stylo-hyoïdien", None, "Musculus stylohyoideus"),
    # Head
    mu("Superficial part of masseter", "masseter_superficial_part", "head", "Masseter, superficial part", "masséter, faisceau superficiel", None, "Pars superficialis musculi masseteris"),
    mu("Deep part of masseter", "masseter_deep_part", "head", "Masseter, deep part", "masséter, faisceau profond", None, "Pars profunda musculi masseteris"),
    mu("Temporalis muscle", "temporalis", "head", "Temporalis", "temporal", None, "Musculus temporalis"),
    mu("Medial pterygoid muscle", "medial_pterygoid", "head", "Medial pterygoid", "ptérygoïdien médial", "ptérygoïdien interne", "Musculus pterygoideus medialis"),
    mu("Superior head of lateral pterygoid muscle", "lateral_pterygoid_superior_head", "head", "Lateral pterygoid, superior head", "ptérygoïdien latéral, chef supérieur", "ptérygoïdien externe", "Caput superius musculi pterygoidei lateralis"),
    mu("Inferior head of lateral pterygoid muscle", "lateral_pterygoid_inferior_head", "head", "Lateral pterygoid, inferior head", "ptérygoïdien latéral, chef inférieur", "ptérygoïdien externe", "Caput inferius musculi pterygoidei lateralis"),
    mu("Frontalis muscle", "frontalis", "head", "Frontalis (occipitofrontalis, frontal belly)", "frontal (occipito-frontal)", None, "Venter frontalis musculi occipitofrontalis"),
    mu("Occipitalis muscle", "occipitalis", "head", "Occipitalis (occipitofrontalis, occipital belly)", "occipital (occipito-frontal)", None, "Venter occipitalis musculi occipitofrontalis"),
    mu("Orbital part of orbicularis oculi", "orbicularis_oculi_orbital_part", "head", "Orbicularis oculi, orbital part", "orbiculaire de l'œil, partie orbitaire", "orbiculaire des paupières", "Pars orbitalis musculi orbicularis oculi"),
    mu("Palpebral part of orbicularis oculi", "orbicularis_oculi_palpebral_part", "head", "Orbicularis oculi, palpebral part", "orbiculaire de l'œil, partie palpébrale", "orbiculaire des paupières", "Pars palpebralis musculi orbicularis oculi"),
    mu("Orbicularis oris muscle", "orbicularis_oris", "head", "Orbicularis oris", "orbiculaire de la bouche", "orbiculaire des lèvres", "Musculus orbicularis oris"),
    mu("Zygomaticus major muscle", "zygomaticus_major", "head", "Zygomaticus major", "grand zygomatique", None, "Musculus zygomaticus major"),
    mu("Zygomaticus minor muscle", "zygomaticus_minor", "head", "Zygomaticus minor", "petit zygomatique", None, "Musculus zygomaticus minor"),
    mu("Bucinator", "buccinator", "head", "Buccinator", "buccinateur", None, "Musculus buccinator"),
    mu("Nasalis muscle", "nasalis", "head", "Nasalis", "nasal", "transverse du nez", "Musculus nasalis"),
    mu("Procerus muscle", "procerus", "head", "Procerus", "procérus", "pyramidal du nez", "Musculus procerus"),
    mu("Levator labii superioris", "levator_labii_superioris", "head", "Levator labii superioris", "élévateur de la lèvre supérieure", "releveur de la lèvre supérieure", "Musculus levator labii superioris"),
    mu("Levator nasolabialis", "levator_labii_superioris_alaeque_nasi", "head", "Levator labii superioris alaeque nasi", "élévateur naso-labial", "releveur de la lèvre supérieure et de l'aile du nez", "Musculus levator labii superioris alaeque nasi"),
    mu("Levator anguli oris", "levator_anguli_oris", "head", "Levator anguli oris", "élévateur de l'angle de la bouche", "canin", "Musculus levator anguli oris"),
    mu("Depressor anguli oris", "depressor_anguli_oris", "head", "Depressor anguli oris", "abaisseur de l'angle de la bouche", "triangulaire des lèvres", "Musculus depressor anguli oris"),
    mu("Depressor labii inferioris", "depressor_labii_inferioris", "head", "Depressor labii inferioris", "abaisseur de la lèvre inférieure", "carré du menton", "Musculus depressor labii inferioris"),
    mu("Mentalis muscle", "mentalis", "head", "Mentalis", "mentonnier", "houppe du menton", "Musculus mentalis"),
    mu("Risorius muscle", "risorius", "head", "Risorius", "risorius", None, "Musculus risorius"),
    mu("Corrugator supercilii", "corrugator_supercilii", "head", "Corrugator supercilii", "corrugateur du sourcil", "sourcilier", "Musculus corrugator supercilii"),
    mu("Depressor septi nasi", "depressor_septi_nasi", "head", "Depressor septi nasi", "abaisseur du septum nasal", "myrtiforme", "Musculus depressor septi nasi"),
]

UPPER_TENDONS = [
    s("Intermediate tendon of digastric muscle", "intermediate_tendon_of_digastric", "tendon", "neck", "Digastric, intermediate tendon", "tendon intermédiaire du digastrique", None, "Tendo intermedius musculi digastrici"),
]

ORDINAL = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth", "Eleventh", "Twelfth"]
ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"]

def nth(n, feminine=False):
    return ("1re" if feminine else "1er") if n == 1 else f"{n}e"

UPPER_BONES = [
    # Skull
    s("Frontal bone", "frontal_bone", B, "head", "Frontal bone", "os frontal", None, "Os frontale"),
    s("Parietal bone", "parietal_bone", B, "head", "Parietal bone", "os pariétal", None, "Os parietale"),
    s("Occipital bone", "occipital_bone", B, "head", "Occipital bone", "os occipital", "occiput", "Os occipitale"),
    s("Temporal bone", "temporal_bone", B, "head", "Temporal bone", "os temporal", None, "Os temporale"),
    s("Sphenoid bone", "sphenoid_bone", B, "head", "Sphenoid bone", "os sphénoïde", None, "Os sphenoidale"),
    s("Zygomatic bone", "zygomatic_bone", B, "head", "Zygomatic bone (cheekbone)", "os zygomatique (pommette)", "os malaire", "Os zygomaticum"),
    s("Maxilla", "maxilla", B, "head", "Maxilla (upper jaw)", "maxillaire", "maxillaire supérieur", "Maxilla"),
    s("Nasal bone", "nasal_bone", B, "head", "Nasal bone", "os nasal", "os propre du nez", "Os nasale"),
    s("Lacrimal bone", "lacrimal_bone", B, "head", "Lacrimal bone", "os lacrymal", "unguis", "Os lacrimale"),
    s("Mandible", "mandible", B, "head", "Mandible (lower jaw)", "mandibule", "maxillaire inférieur", "Mandibula"),
    s("Hyoid bone", "hyoid_bone", B, "neck", "Hyoid bone", "os hyoïde", None, "Os hyoideum"),
    # Spine
    s("Atlas (C1)", "atlas", B, "neck", "Atlas (C1)", "atlas (C1)", "1re vertèbre cervicale", "Atlas"),
    s("Axis (C2)", "axis", B, "neck", "Axis (C2)", "axis (C2)", "2e vertèbre cervicale", "Axis"),
] + [
    s(f"Vertebra C{n}", f"vertebra_c{n}", B, "neck", f"Vertebra C{n}", f"vertèbre C{n}", f"{n}e vertèbre cervicale", f"Vertebra cervicalis {ROMAN[n - 1]}")
    for n in range(3, 8)
] + [
    s(f"Vertebra T{n}", f"vertebra_t{n}", B, "upper_back", f"Vertebra T{n}", f"vertèbre T{n}", f"{nth(n, True)} vertèbre thoracique (D{n})", f"Vertebra thoracica {ROMAN[n - 1]}")
    for n in range(1, 13)
] + [
    # Thorax
    s(f"{ORDINAL[n - 1]} rib", f"{ORDINAL[n - 1].lower()}_rib", B, "chest", f"{ORDINAL[n - 1]} rib", f"{nth(n, True)} côte", "côte flottante" if n > 10 else None, f"Costa {ROMAN[n - 1]}")
    for n in range(1, 13)
] + [
    s("Manubrium of sternum", "manubrium_of_sternum", B, "chest", "Manubrium of sternum", "manubrium sternal", "poignée du sternum", "Manubrium sterni"),
    s("Body of sternum", "body_of_sternum", B, "chest", "Body of sternum", "corps du sternum", None, "Corpus sterni"),
    s("Xiphoid process", "xiphoid_process", B, "chest", "Xiphoid process", "processus xiphoïde", "appendice xiphoïde", "Processus xiphoideus"),
    # Shoulder and arm
    s("Clavicle", "clavicle", B, "shoulder", "Clavicle (collarbone)", "clavicule", None, "Clavicula"),
    s("Scapula", "scapula", B, "shoulder", "Scapula (shoulder blade)", "scapula", "omoplate", "Scapula"),
    s("Humerus", "humerus", B, "arm", "Humerus", "humérus", None, "Humerus"),
    s("Radius", "radius", B, "forearm", "Radius", "radius", None, "Radius"),
    s("Ulna", "ulna", B, "forearm", "Ulna", "ulna", "cubitus", "Ulna"),
    # Wrist
    s("Scaphoid bone", "scaphoid_bone", B, "wrist", "Scaphoid", "scaphoïde", None, "Os scaphoideum"),
    s("Lunate bone", "lunate_bone", B, "wrist", "Lunate", "lunatum", "semi-lunaire", "Os lunatum"),
    s("Triquetrum bone", "triquetrum_bone", B, "wrist", "Triquetrum", "triquétrum", "pyramidal", "Os triquetrum"),
    s("Pisiform bone", "pisiform_bone", B, "wrist", "Pisiform", "pisiforme", None, "Os pisiforme"),
    s("Trapezium bone", "trapezium_bone", B, "wrist", "Trapezium", "trapèze (os du carpe)", None, "Os trapezium"),
    s("Trapezoid bone", "trapezoid_bone", B, "wrist", "Trapezoid", "trapézoïde", None, "Os trapezoideum"),
    s("Capitate bone", "capitate_bone", B, "wrist", "Capitate", "capitatum", "grand os", "Os capitatum"),
    s("Hamate bone", "hamate_bone", B, "wrist", "Hamate", "hamatum", "os crochu", "Os hamatum"),
] + [
    s(f"{ORDINAL[n - 1]} metacarpal bone", f"{ORDINAL[n - 1].lower()}_metacarpal_bone", B, "hand", f"{ORDINAL[n - 1]} metacarpal", f"{nth(n)} métacarpien", None, f"Os metacarpi {ROMAN[n - 1]}")
    for n in range(1, 6)
]

# The fingers: Z-Anatomy's ordinal, the id's word, the French "of" phrase, the Latin genitive
FINGERS = [
    ("first", "thumb", "du pouce", "pollicis"),
    ("second", "index_finger", "de l'index", "indicis"),
    ("third", "middle_finger", "du majeur", "digiti medii"),
    ("fourth", "ring_finger", "de l'annulaire", "digiti anularis"),
    ("fifth", "little_finger", "de l'auriculaire", "digiti minimi manus"),
]
for ordinal, word, de, gen in FINGERS:
    rows = [("Proximal", "proximale", "proximalis", "1re"), ("Middle", "moyenne", "media", "2e"), ("Distal", "distale", "distalis", "3e")]
    if word == "thumb":
        rows = [("Proximal", "proximale", "proximalis", "1re"), ("Distal", "distale", "distalis", "2e")]
    for english, french, latin, rank in rows:
        UPPER_BONES.append(s(
            f"{english} phalanx of {ordinal} finger of hand", f"{english.lower()}_phalanx_of_{word}", B, "hand",
            f"{english} phalanx of {word.replace('_', ' ')}", f"phalange {french} {de}", f"{rank} phalange {de}",
            f"Phalanx {latin} {gen}"))

DISCS = ["C2-C3", "C3-C4", "C4-C5", "C5-C6", "C6-C7", "C7-T1"] + [f"T{n}-T{n + 1}" for n in range(1, 12)] + ["T12-L1"]

UPPER_CARTILAGES = [
    s(f"Intervertebral disc {d}", f"intervertebral_disc_{d.lower().replace('-', '_')}", C, "neck" if d.startswith("C") else "upper_back",
      f"Intervertebral disc {d}", f"disque {d}", f"disque intervertébral {d}", f"Discus intervertebralis {d}")
    for d in DISCS
] + [
    s(f"Costal cartilage of {ORDINAL[n - 1].lower()} rib", f"costal_cartilage_of_{ORDINAL[n - 1].lower()}_rib", C, "chest",
      f"Costal cartilage of {ORDINAL[n - 1].lower()} rib", f"cartilage costal de la {nth(n, True)} côte", None, f"Cartilago costalis {ROMAN[n - 1]}")
    for n in range(1, 11)
] + [
    s("Glenoid labrum", "glenoid_labrum", C, "shoulder", "Glenoid labrum", "labrum glénoïdal", "bourrelet glénoïdien", "Labrum glenoidale"),
    s("Articular disc of distal radio-ulnar joint", "articular_disc_of_distal_radio_ulnar_joint", C, "wrist", "Articular disc of distal radio-ulnar joint (TFCC)", "disque articulaire radio-ulnaire distal", "ligament triangulaire (TFCC)", "Discus articularis articulationis radioulnaris distalis"),
    s("Articular disc of temporomandibular joint", "articular_disc_of_temporomandibular_joint", C, "head", "Articular disc of temporomandibular joint", "disque de l'articulation temporo-mandibulaire", "ménisque de l'ATM", "Discus articularis articulationis temporomandibularis"),
    s("Thyroid cartilage", "thyroid_cartilage", C, "neck", "Thyroid cartilage (Adam's apple)", "cartilage thyroïde", "pomme d'Adam", "Cartilago thyroidea"),
    s("Cricoid cartilage", "cricoid_cartilage", C, "neck", "Cricoid cartilage", "cartilage cricoïde", None, "Cartilago cricoidea"),
    s("Nasal septal cartilage", "nasal_septal_cartilage", C, "head", "Nasal septal cartilage", "cartilage septal du nez", "cloison nasale", "Cartilago septi nasi"),
    s("Lateral process of nasal septal cartilage", "lateral_nasal_cartilage", C, "head", "Lateral nasal cartilage", "cartilage latéral du nez", "cartilage triangulaire", "Processus lateralis cartilaginis septi nasi"),
    s("Major alar cartilage", "major_alar_cartilage", C, "head", "Major alar cartilage", "grand cartilage alaire", "cartilage de l'aile du nez", "Cartilago alaris major"),
]

UPPER_LIGAMENTS = [
    # Spine and ribs
    s("Nuchal ligament", "nuchal_ligament", L, "neck", "Nuchal ligament", "ligament nucal", "ligament cervical postérieur", "Ligamentum nuchae"),
    s("Costotransverse ligament", "costotransverse_ligaments", L, "upper_back", "Costotransverse ligaments", "ligaments costo-transversaires", None, "Ligamenta costotransversaria"),
    s("Radiate ligament of head of rib", "radiate_ligaments_of_head_of_rib", L, "upper_back", "Radiate ligaments of heads of ribs", "ligaments radiés de la tête des côtes", "ligaments costo-vertébraux", "Ligamenta capitis costae radiata"),
    # Shoulder girdle
    s("Coraco-acromial ligament", "coracoacromial_ligament", L, "shoulder", "Coracoacromial ligament", "ligament coraco-acromial", "ligament acromio-coracoïdien", "Ligamentum coracoacromiale"),
    s("Acromioclavicular ligament", "acromioclavicular_ligament", L, "shoulder", "Acromioclavicular ligament", "ligament acromio-claviculaire", None, "Ligamentum acromioclaviculare"),
    s("Conoid ligament", "conoid_ligament", L, "shoulder", "Conoid ligament (coracoclavicular)", "ligament conoïde (coraco-claviculaire)", None, "Ligamentum conoideum"),
    s("Trapezoid ligament", "trapezoid_ligament", L, "shoulder", "Trapezoid ligament (coracoclavicular)", "ligament trapézoïde (coraco-claviculaire)", None, "Ligamentum trapezoideum"),
    s("Superior transverse scapular ligament", "superior_transverse_scapular_ligament", L, "shoulder", "Superior transverse scapular ligament", "ligament transverse supérieur de la scapula", "ligament coracoïdien", "Ligamentum transversum scapulae superius"),
    s("Anterior sternoclavicular ligament", "anterior_sternoclavicular_ligament", L, "shoulder", "Anterior sternoclavicular ligament", "ligament sterno-claviculaire antérieur", None, "Ligamentum sternoclaviculare anterius"),
    s("Posterior sternoclavicular ligament", "posterior_sternoclavicular_ligament", L, "shoulder", "Posterior sternoclavicular ligament", "ligament sterno-claviculaire postérieur", None, "Ligamentum sternoclaviculare posterius"),
    s("Costoclavicular ligament", "costoclavicular_ligament", L, "shoulder", "Costoclavicular ligament", "ligament costo-claviculaire", None, "Ligamentum costoclaviculare"),
    s("Interclavicular ligament", "interclavicular_ligament", L, "shoulder", "Interclavicular ligament", "ligament interclaviculaire", None, "Ligamentum interclaviculare"),
    # Shoulder joint
    s("Coracohumeral ligament", "coracohumeral_ligament", L, "shoulder", "Coracohumeral ligament", "ligament coraco-huméral", None, "Ligamentum coracohumerale"),
    s("Superior glenohumeral ligament", "superior_glenohumeral_ligament", L, "shoulder", "Superior glenohumeral ligament", "ligament gléno-huméral supérieur", None, "Ligamentum glenohumerale superius"),
    s("Middle glenohumeral ligament", "middle_glenohumeral_ligament", L, "shoulder", "Middle glenohumeral ligament", "ligament gléno-huméral moyen", None, "Ligamentum glenohumerale medium"),
    s("Inferior glenohumeral ligament", "inferior_glenohumeral_ligament", L, "shoulder", "Inferior glenohumeral ligament", "ligament gléno-huméral inférieur", None, "Ligamentum glenohumerale inferius"),
    s("Transverse humeral ligament", "transverse_humeral_ligament", L, "shoulder", "Transverse humeral ligament", "ligament huméral transverse", None, "Ligamentum transversum humeri"),
    # Elbow and forearm
    s("Annular ligament of radius", "annular_ligament_of_radius", L, "elbow", "Annular ligament of radius", "ligament annulaire du radius", None, "Ligamentum anulare radii"),
    s("Radial collateral ligament", "radial_collateral_ligament_of_elbow", L, "elbow", "Radial collateral ligament of elbow", "ligament collatéral radial du coude", "ligament latéral externe du coude", "Ligamentum collaterale radiale"),
    s("Ulnar collateral ligament", "ulnar_collateral_ligament_of_elbow", L, "elbow", "Ulnar collateral ligament of elbow", "ligament collatéral ulnaire du coude", "ligament latéral interne du coude", "Ligamentum collaterale ulnare"),
    s("Interosseous membrane of forearm", "interosseous_membrane_of_forearm", L, "forearm", "Interosseous membrane of forearm", "membrane interosseuse de l'avant-bras", None, "Membrana interossea antebrachii"),
    # Wrist and hand
    s("Radial collateral ligament of wrist joint", "radial_collateral_ligament_of_wrist", L, "wrist", "Radial collateral ligament of wrist", "ligament collatéral radial du carpe", "ligament latéral externe du poignet", "Ligamentum collaterale carpi radiale"),
    s("Ulnar collateral ligament of wrist joint", "ulnar_collateral_ligament_of_wrist", L, "wrist", "Ulnar collateral ligament of wrist", "ligament collatéral ulnaire du carpe", "ligament latéral interne du poignet", "Ligamentum collaterale carpi ulnare"),
    s("Dorsal radiocarpal ligament", "dorsal_radiocarpal_ligament", L, "wrist", "Dorsal radiocarpal ligament", "ligament radio-carpien dorsal", None, "Ligamentum radiocarpale dorsale"),
    s("Radioscaphocapitate ligament", "radioscaphocapitate_ligament", L, "wrist", "Radioscaphocapitate ligament (palmar radiocarpal)", "ligament radio-scapho-capital", "ligament radio-carpien palmaire", "Ligamentum radioscaphocapitatum"),
    s("Scapholunate interosseous ligament", "scapholunate_interosseous_ligament", L, "wrist", "Scapholunate interosseous ligament", "ligament scapho-lunaire", None, "Ligamentum scapholunatum interosseum"),
    s("Collateral metacarpophalangeal ligaments", "collateral_metacarpophalangeal_ligaments", L, "hand", "Collateral metacarpophalangeal ligaments", "ligaments collatéraux métacarpo-phalangiens", None, "Ligamenta collateralia articulationum metacarpophalangearum"),
    s("Collateral interphalangeal ligaments of hand", "collateral_interphalangeal_ligaments_of_hand", L, "hand", "Collateral interphalangeal ligaments of hand", "ligaments collatéraux interphalangiens de la main", None, "Ligamenta collateralia articulationum interphalangearum manus"),
    s("Palmar interphalangeal ligaments", "palmar_interphalangeal_ligaments", L, "hand", "Palmar interphalangeal ligaments (palmar plates)", "ligaments palmaires interphalangiens", "plaques palmaires", "Ligamenta palmaria articulationum interphalangearum manus"),
    s("Deep transverse metacarpal ligament", "deep_transverse_metacarpal_ligament", L, "hand", "Deep transverse metacarpal ligament", "ligament métacarpien transverse profond", None, "Ligamentum metacarpale transversum profundum"),
    # Jaw
    s("Lateral temporomandibular ligament", "lateral_temporomandibular_ligament", L, "head", "Lateral temporomandibular ligament", "ligament latéral de l'articulation temporo-mandibulaire", "ligament latéral de l'ATM", "Ligamentum laterale articulationis temporomandibularis"),
]

UPPER_FASCIAS = [
    s("Epicranial aponeurosis", "epicranial_aponeurosis", F, "head", "Epicranial aponeurosis (galea)", "aponévrose épicrânienne", "galéa", "Aponeurosis epicranialis"),
    s("Flexor retinaculum of wrist", "flexor_retinaculum_of_wrist", F, "wrist", "Flexor retinaculum of wrist (carpal tunnel)", "rétinaculum des fléchisseurs (canal carpien)", "ligament annulaire antérieur du carpe", "Retinaculum musculorum flexorum manus"),
    s("Extensor retinaculum of wrist", "extensor_retinaculum_of_wrist", F, "wrist", "Extensor retinaculum of wrist", "rétinaculum des extenseurs du poignet", "ligament annulaire postérieur du carpe", "Retinaculum musculorum extensorum manus"),
    s("Palmar aponeurosis", "palmar_aponeurosis", F, "hand", "Palmar aponeurosis", "aponévrose palmaire", None, "Aponeurosis palmaris"),
]

UPPER_BURSAE = [
    s("Subacromial bursa", "subacromial_bursa", U, "shoulder", "Subacromial bursa", "bourse sous-acromiale", None, "Bursa subacromialis"),
    s("Subdeltoid bursa", "subdeltoid_bursa", U, "shoulder", "Subdeltoid bursa", "bourse sous-deltoïdienne", None, "Bursa subdeltoidea"),
    s("Subcutaneous acromial bursa", "subcutaneous_acromial_bursa", U, "shoulder", "Subcutaneous acromial bursa", "bourse sous-cutanée acromiale", None, "Bursa subcutanea acromialis"),
    s("Coracobrachial bursa", "coracobrachial_bursa", U, "shoulder", "Coracobrachial bursa", "bourse du coraco-brachial", None, "Bursa musculi coracobrachialis"),
    s("Subtendinous bursa of infraspinatus muscle", "subtendinous_bursa_of_infraspinatus", U, "shoulder", "Subtendinous bursa of infraspinatus", "bourse sous-tendineuse de l'infra-épineux", None, "Bursa subtendinea musculi infraspinati"),
    s("Subtendinous bursa of teres major muscle", "subtendinous_bursa_of_teres_major", U, "shoulder", "Subtendinous bursa of teres major", "bourse sous-tendineuse du grand rond", None, "Bursa subtendinea musculi teretis majoris"),
    s("Subtendinous bursa of trapezius muscle", "subtendinous_bursa_of_trapezius", U, "shoulder", "Subtendinous bursa of trapezius", "bourse sous-tendineuse du trapèze", None, "Bursa subtendinea musculi trapezii"),
    s("Bicipitoradial bursa", "bicipitoradial_bursa", U, "elbow", "Bicipitoradial bursa", "bourse bicipito-radiale", None, "Bursa bicipitoradialis"),
    s("Subtendinous bursa of triceps brachii muscle", "subtendinous_bursa_of_triceps_brachii", U, "elbow", "Subtendinous bursa of triceps brachii", "bourse sous-tendineuse du triceps brachial", "bourse olécrânienne profonde", "Bursa subtendinea musculi tricipitis brachii"),
    # Synovial tendon sheaths: the bursa layer, as synovial structures
    s("Tendon sheath - abd. pollicis longus - ext. pollicis brevis", "tendon_sheath_of_abductor_longus_and_extensor_pollicis_brevis", U, "wrist", "Tendon sheath of abductor pollicis longus and extensor pollicis brevis (De Quervain)", "gaine synoviale du long abducteur et du court extenseur du pouce", "1er compartiment dorsal (De Quervain)", "Vagina tendinum musculorum abductoris longi et extensoris pollicis brevis"),
    s("Common flexor tendon sheath", "common_flexor_tendon_sheath", U, "wrist", "Common flexor tendon sheath", "gaine synoviale commune des fléchisseurs", None, "Vagina communis tendinum musculorum flexorum"),
]

MUSCLES = MUSCLES + UPPER_MUSCLES
WHOLE = WHOLE + UPPER_TENDONS + UPPER_BONES + UPPER_CARTILAGES + UPPER_LIGAMENTS + UPPER_FASCIAS + UPPER_BURSAE

# The spine's long ligaments, by segment: the lumbar part keeps the id (it was the whole structure
# when the model stopped at L1), the thoracic one runs from the top of L1 to the top of T1, the
# cervical one above. (id prefix, region, English, French, Latin)
SPINE_LIGAMENTS = {
    "anterior_longitudinal_ligament", "posterior_longitudinal_ligament", "ligamenta_flava",
    "supraspinous_ligament", "interspinous_ligaments", "intertransverse_ligaments",
}
SPINE_BOUNDS = ("Vertebra L1", "Vertebra T1")
SPINE_PARTS = [
    ("thoracic_part_of_", "upper_back", "thoracic part", "partie thoracique", "pars thoracica"),
    ("cervical_part_of_", "neck", "cervical part", "partie cervicale", "pars cervicalis"),
]

# The tendons several muscles share
COMMON_TENDONS = {
    "pectoralis_major_tendon": s(None, "pectoralis_major_tendon", "tendon", "shoulder", "Pectoralis major tendon", "tendon du grand pectoral", None, "Tendo musculi pectoralis majoris"),
    "biceps_brachii_distal_tendon": s(None, "biceps_brachii_distal_tendon", "tendon", "elbow", "Biceps brachii distal tendon", "tendon distal du biceps brachial", "tendon bicipital au coude", "Tendo musculi bicipitis brachii (distalis)"),
    "triceps_brachii_tendon": s(None, "triceps_brachii_tendon", "tendon", "elbow", "Triceps brachii tendon", "tendon du triceps brachial", "tendon tricipital", "Tendo musculi tricipitis brachii"),
    "common_extensor_tendon": s(None, "common_extensor_tendon", "tendon", "elbow", "Common extensor tendon (lateral epicondyle)", "tendon commun des extenseurs (épicondyle latéral)", "tendon des épicondyliens (tennis elbow)", "Tendo communis musculorum extensorum"),
    "common_flexor_tendon": s(None, "common_flexor_tendon", "tendon", "elbow", "Common flexor tendon (medial epicondyle)", "tendon commun des fléchisseurs (épicondyle médial)", "tendon des épitrochléens (golf elbow)", "Tendo communis musculorum flexorum"),
    "extensor_carpi_ulnaris_distal_tendon": s(None, "extensor_carpi_ulnaris_distal_tendon", "tendon", "wrist", "Extensor carpi ulnaris distal tendon", "tendon distal de l'extenseur ulnaire du carpe", "tendon du cubital postérieur", "Tendo musculi extensoris carpi ulnaris (distalis)"),
    "flexor_carpi_ulnaris_distal_tendon": s(None, "flexor_carpi_ulnaris_distal_tendon", "tendon", "wrist", "Flexor carpi ulnaris distal tendon", "tendon distal du fléchisseur ulnaire du carpe", "tendon du cubital antérieur", "Tendo musculi flexoris carpi ulnaris (distalis)"),
    "flexor_digitorum_superficialis_distal_tendon": s(None, "flexor_digitorum_superficialis_distal_tendon", "tendon", "hand", "Flexor digitorum superficialis distal tendon", "tendon distal du fléchisseur superficiel des doigts", "tendons du fléchisseur commun superficiel", "Tendo musculi flexoris digitorum superficialis (distalis)"),
}

TENDON_ALT.update({
    "long_head_of_biceps_brachii_proximal_tendon": "tendon du long biceps",
    "short_head_of_biceps_brachii_proximal_tendon": "tendon du court biceps",
    "infraspinatus_distal_tendon": "tendon du sous-épineux",
    "latissimus_dorsi_distal_tendon": "tendon du grand dorsal",
    "brachioradialis_distal_tendon": "tendon du long supinateur",
    "extensor_carpi_radialis_longus_distal_tendon": "tendon du premier radial",
    "extensor_carpi_radialis_brevis_distal_tendon": "tendon du deuxième radial",
    "abductor_pollicis_longus_distal_tendon": "tendon du long abducteur du pouce (De Quervain)",
    "extensor_pollicis_brevis_distal_tendon": "tendon du court extenseur du pouce (De Quervain)",
    "flexor_carpi_radialis_distal_tendon": "tendon du grand palmaire",
    "palmaris_longus_distal_tendon": "tendon du petit palmaire",
    "extensor_digitorum_distal_tendon": "tendons de l'extenseur commun des doigts",
    "flexor_digitorum_profundus_distal_tendon": "tendons du fléchisseur commun profond",
})

# Everything of the upper body, lighter than the runner's legs: a mesh over 1,500 triangles brought
# to 1,500, never under 12 % of its own
UPPER_DECIMATE = (1500, 0.12)
for e in UPPER_TENDONS + UPPER_BONES + UPPER_CARTILAGES + UPPER_LIGAMENTS + UPPER_FASCIAS + UPPER_BURSAE:
    e["upper"] = True
