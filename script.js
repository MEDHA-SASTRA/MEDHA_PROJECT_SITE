/* =====================  EDIT YOUR CONTENT HERE  ===================== */
const SITE = {
  tagline: "Mathematics Education through Digital and Human-centred AI",
  logoSrc: "",                // e.g. "src/logo.png" or a full image URL. Empty = temporary text placeholder.
  copyright: "© 2026 MEDHA Project. All rights reserved.",
  geogebraPracticeUrl: "https://www.geogebra.org/calculator", // GeoGebra interactive math practice destination
  social: [],                 // e.g. [{label:"YouTube", url:"https://youtube.com/..."}] – shown only if filled
  contact: {
    email: "shanthi@cse.sastra.edu",                // e.g. "medha@example.edu"
    phone: "0435-2426823",
    institution: "SASTRA Deemed to be University – Srinivasa Ramanujan Centre",
    address: ""
  }
};
const ABOUT = {
  intro: "MEDHA is a capacity-building initiative that supports high school mathematics teachers and students in understanding Mathematics through digital resources and human-centred AI.",
  items: [
    {
      t: "About the Project",
      d: "MEDHA is a structured Professional Development Programme designed to build Technological Pedagogical Content Knowledge (TPACK) among mathematics teachers through the integrated use of dynamic mathematics software and human-centered Artificial Intelligence tools.\n\nThe programme focuses on two industry-standard platforms: GeoGebra and Desmos, integrated with Generative AI assistants. While GeoGebra and Desmos enable visual exploration and dynamic conceptual understanding, Generative AI is used as a thought partner for lesson design, item generation, and creation of differentiated resources — keeping the teacher at the center of pedagogical decision-making."
    },
    {
      t: "Vision and Mission",
      d: "To transform Mathematics education through AI-driven, inclusive, and innovative learning.\n\n To empower teachers with AI tools and digital resources for effective, equitable, and engaging Mathematics education."
    },
    {
      t: "Learning Objectives",
      d: "To understand the role of AI and digital tools in modern mathematics teaching.\n\nTo create geometric constructions, graphs, and dynamic models using GeoGebra.\n\nTo plot functions, build sliders, and design interactive classroom activities using Desmos.\n\nTo use AI tools to generate lesson plans, questions, worked examples, and assessments.\n\nTo integrate these tools into the existing curriculum in a practical and time-efficient manner\n\nTo assess students’ understanding using digital and interactive evaluation methods."
    },
    {
      t: "Target Audience",
      d: "School mathematics teachers teaching at the  upper primary, secondary and  higher secondary levels in government, aided, and private schools. B.Ed. Students can also benefit from this training."
    },
    {
      t: "Educational Benefits",
      d: "Interactive digital tools offer several benefits in mathematics education. They make abstract concepts such as functions, transformations, and geometric paths easier to understand through dynamic diagrams. Students engage in active learning by experimenting with sliders and constructions to discover mathematical rules on their own.\n\n  AI tools help teachers save time by preparing worksheets, quizzes, and lesson ideas quickly. Students receive instant feedback, enabling them to check their answers and correct misconceptions.\n\n  Learning activities can be personalised to suit students’ different learning levels and speeds."
    }
  ]
};
const VISION = [
  { t: " ", d: "To transform school Mathematics education through Digital and Human-Centred Artificial Intelligence (AI), fostering conceptual understanding, logical reasoning, creativity, and problem-solving skills among students, while building an inclusive, innovative, and future-ready learning ecosystem." },
  { t: " ", d: "To empower school Mathematics teachers, particularly those teaching Grades VI–XII, through structured training and hands-on exposure to AI tools, digital applications, and innovative pedagogical practices. MEDHA aims to promote AI-assisted lesson planning, assessment, mathematical concept visualization, and digital teaching material development; address classroom learning challenges through AI-based solutions; and establish a sustainable ecosystem of reusable educational resources and collaborative innovation to improve Mathematics teaching and learning, with particular emphasis on equitable access for rural and underserved schools." },
  {
    t: " ",
    d: " Improved understanding: Students move from rote learning to conceptual understanding and reasoning.\n\n Higher engagement: Interactive lessons raise interest, participation, and curiosity in mathematics.\n\n Reduced fear of maths: Visual and playful exploration makes the subject less intimidating.\n\n Multiplier effect: Each trained teacher reaches hundreds of students and can mentor colleagues, so the impact spreads across schools.\n\n Long-term outcomes: Stronger problem-solving, analytical, and digital skills that prepare students for higher studies."
  }
];
/* GeoGebra Manual PDFs: ONE manual card per class/term. Class 6 & 7 have one per TERM (shown after a term is selected).
   List the available PDF files for each class/term. Left empty = the Manual card shows "PDF not added yet". */
let MANUALS = {
  6: {
    1: [
      { title: "6th Standard Manual", url: "manuals/6th Standard Manual.pdf" }
    ],
    2: [],
    3: []
  },
  7: {
    1: [
      { title: "Manual Class 7 Term 1", url: "manuals/Manual Class7 Term 1.pdf" }
    ],
    2: [
      { title: "Class 7 term 2 Manual", url: "manuals/Class 7 term 2 Manual.pdf" },
      { title: "Class 7 term 2 Chapter 1 - Manual", url: "manuals/Class 7 term 2 Chapter 1 - Manual.pdf" },
      { title: "Class 7 term 2 Chapter 3 - Manual", url: "manuals/Class 7 term 2 Chapter 3-Manual.pdf" }
    ],
    3: [
      { title: "GeoGebra Algebra 7th Standard 3rd Term", url: "manuals/GeoGebra_Algebra_7th_Standard_3rd_term.pdf" },
      { title: "GeoGebra Algebra 7th Standard 3rd Term (Part 2)", url: "manuals/GeoGebra_Algebra_7th_Standard_3rd_term-1.pdf" }
    ]
  },
  8: [
    { title: "Algebra 8th Std", url: "manuals/Algebra_8th Std.pdf" }
  ],
  9: [
    { title: "Algebra 9th Std", url: "manuals/9th Algebra Manual.pdf" }
  ]
};
/* Term / syllabus navigation options per class (Class 6 & 7 have 3 terms; Class 8 uses Full Syllabus; Class 9 shows chapters directly). */
let TERM_OPTIONS = {
  6: [
    { id: 1, label: "Term 1" },
    { id: 2, label: "Term 2" },
    { id: 3, label: "Term 3" }
  ],
  7: [
    { id: 1, label: "Term 1" },
    { id: 2, label: "Term 2" },
    { id: 3, label: "Term 3" }
  ],
  8: [
    { id: "full", label: "Full Syllabus" }
  ]
};
/* Video & GeoGebra Manual difficulty levels and supported languages available inside each chapter card. */
const VIDEO_LEVELS = [
  { key: "low", label: "Easy Level" },
  { key: "medium", label: "Medium Level" },
  { key: "high", label: "High Level" }
];
const VIDEO_LANGUAGES = [
  { key: "en", label: "English", displayLabel: "English", emptyMessage: "English videos will be available soon." },
  { key: "ta", label: "தமிழ்", displayLabel: "Tamil", emptyMessage: "தமிழ் காணொளிகள் விரைவில் கிடைக்கும்." }
];
function normalizeVideoLanguage(lang) {
  return String(lang || "").trim().toLowerCase() === "ta" ? "ta" : "en";
}
function videoLangInfo(langKey) {
  const k = normalizeVideoLanguage(langKey);
  return VIDEO_LANGUAGES.find(x => x.key === k) || VIDEO_LANGUAGES[0];
}
/* Chapters sourced from Mathematics_Syllabus_6th_to_8th.xlsx (plus preserved Class 9 chapters).
   To add or update a video for any level, set levels.low, levels.medium, or levels.high to:
   - null (not added yet)
   - a file path string, e.g. "src/Videos/..."
   - an object { title: "...", url: "src/Videos/..." }
   - an array of strings or { title, url } objects */
let LESSONS = [
  {
    "cls": 6,
    "term": 1,
    "no": 1,
    "title": "Numbers",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 1,
    "no": 2,
    "title": "Introduction to Algebra",
    "topic": "Algebra",
    "image": "src/cards/algebra.svg",
    "desc": "",
    "levels": {
      "low": [
        {
          "title": "Algebraic Properties",
          "url": "src/Videos/Class_6/Class_6_Video1.mp4"
        },
        {
          "title": "Number Pattern Detection",
          "url": "src/Videos/Class_6/Class_6_Video2.mp4"
        },
        {
          "title": "Length of the shapes",
          "url": "src/Videos/Class_6/Class_6_Video3.mp4"
        },
        {
          "title": "Shape Pattern Detection",
          "url": "src/Videos/Class_6/Class_6_Video4.mp4"
        }
      ],
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 1,
    "no": 3,
    "title": "Ratio and Proportion",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 1,
    "no": 4,
    "title": "Geometry",
    "topic": "Geometry",
    "image": "src/cards/geometry.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 1,
    "no": 5,
    "title": "Statistics",
    "topic": "Statistics",
    "image": "src/cards/statistics.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 1,
    "no": 6,
    "title": "Information Processing",
    "topic": "Information Processing",
    "image": "src/cards/default.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 2,
    "no": 1,
    "title": "Numbers",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 2,
    "no": 2,
    "title": "Measurements",
    "topic": "Mensuration",
    "image": "src/cards/mensuration.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 2,
    "no": 3,
    "title": "Bill, Profit and Loss",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 2,
    "no": 4,
    "title": "Geometry",
    "topic": "Geometry",
    "image": "src/cards/geometry.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 2,
    "no": 5,
    "title": "Information Processing",
    "topic": "Information Processing",
    "image": "src/cards/default.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 3,
    "no": 1,
    "title": "Fractions",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 3,
    "no": 2,
    "title": "Integers",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 3,
    "no": 3,
    "title": "Perimeter and Area",
    "topic": "Mensuration",
    "image": "src/cards/mensuration.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 3,
    "no": 4,
    "title": "Symmetry",
    "topic": "Geometry",
    "image": "src/cards/geometry.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 6,
    "term": 3,
    "no": 5,
    "title": "Information Processing",
    "topic": "Information Processing",
    "image": "src/cards/default.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 1,
    "no": 1,
    "title": "Number System",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 1,
    "no": 2,
    "title": "Measurements",
    "topic": "Mensuration",
    "image": "src/cards/mensuration.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 1,
    "no": 3,
    "title": "Algebra",
    "topic": "Algebra",
    "image": "src/cards/algebra.svg",
    "desc": "",
    "levels": {
      "low": [
        {
          "title": "Exploring Expressions, Distributive Property and Consecutive Numbers",
          "url": "/src/Videos/Class_7_Term1/Class_7_Term1_Video1.mp4"
        },
        {
          "title": "Adding Algebraic Expressions and Solving Equations",
          "url": "/src/Videos/Class_7_Term1/Class_7_Term1_Video2_new.mp4"
        }
      ],
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 1,
    "no": 4,
    "title": "Direct and Inverse Proportion",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 1,
    "no": 5,
    "title": "Geometry",
    "topic": "Geometry",
    "image": "src/cards/geometry.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 1,
    "no": 6,
    "title": "Information Processing",
    "topic": "Information Processing",
    "image": "src/cards/default.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 2,
    "no": 1,
    "title": "Number System",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 2,
    "no": 2,
    "title": "Measurements",
    "topic": "Mensuration",
    "image": "src/cards/mensuration.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 2,
    "no": 3,
    "title": "Algebra",
    "topic": "Algebra",
    "image": "src/cards/algebra.svg",
    "desc": "",
    "levels": {
      "low": [
        {
          "title": "Numbers in exponential form",
          "url": "/src/Videos/Class_7_Term2/Chapter_1/Class_7_term2_chapter_1-video.mp4"
        },
        {
          "title": "Laws of exponents – Part 1",
          "url": "src/Videos/Class_7_Term2/Chapter_2/Class_7_Term2_Chapter_2_Video1.mp4"
        },
        {
          "title": "Laws of exponents – Part 2",
          "url": "src/Videos/Class_7_Term2/Chapter_2/Class_7_Term2_chapter_2 _video2.mp4"
        },
        {
          "title": "Unit digit of a Number in exponential form",
          "url": "/src/Videos/Class_7_Term2/Chapter_3/class_7_term_2_chapter_3_video.mp4"
        }
      ],
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 2,
    "no": 4,
    "title": "Geometry",
    "topic": "Geometry",
    "image": "src/cards/geometry.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 2,
    "no": 5,
    "title": "Information Processing",
    "topic": "Information Processing",
    "image": "src/cards/default.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 3,
    "no": 1,
    "title": "Number System",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 3,
    "no": 2,
    "title": "Percentage and Simple Interest",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 3,
    "no": 3,
    "title": "Algebra",
    "topic": "Algebra",
    "image": "src/cards/algebra.svg",
    "desc": "",
    "levels": {
      "low": [
        {
          "title": "Geometric Representation of the identity",
          "url": "src/Videos/Class_7_Term3/class-7-Term-3-video-1.mp4"
        },
        {
          "title": "Factorisation Using Identities",
          "url": "src/Videos/Class_7_Term3/class-7-Term-3-video-2.mp4"
        },
        {
          "title": "Graphical representation of Inequation",
          "url": "src/Videos/Class_7_Term3/class-7-Term-3-video-3.mp4"
        },
        {
          "title": "Simple Linear Inequation on a Number Line",
          "url": "src/Videos/Class_7_Term3/class-7-Term-3-video-4.mp4"
        },
        {
          "title": "Proving Algebraic Difference Identities",
          "url": "src/Videos/Class_7_Term3/class-7-Term-3-video-5.mp4"
        }
      ],
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 3,
    "no": 4,
    "title": "Geometry",
    "topic": "Geometry",
    "image": "src/cards/geometry.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 3,
    "no": 5,
    "title": "Statistics",
    "topic": "Statistics",
    "image": "src/cards/statistics.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 7,
    "term": 3,
    "no": 6,
    "title": "Information Processing",
    "topic": "Information Processing",
    "image": "src/cards/default.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 8,
    "term": "full",
    "no": 1,
    "title": "Set Language",
    "topic": "Set Language",
    "image": "src/cards/default.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 8,
    "term": "full",
    "no": 2,
    "title": "Real Numbers",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 8,
    "term": "full",
    "no": 3,
    "title": "Algebra",
    "topic": "Algebra",
    "image": "src/cards/algebra.svg",
    "desc": "",
    "levels": {
      "low": [
        {
          "title": "Solving a Simple Linear Equation",
          "url": "/src/Videos/Class_8/class_8_video_1.mp4"
        },
        {
          "title": "Graphing Linear Equations",
          "url": "/src/Videos/Class_8/class_8_video_2.mp4"
        },
        {
          "title": "Expansion of (x + a)³",
          "url": "/src/Videos/Class_8/class_8_video_3.mp4"
        },
        {
          "title": "Product of Monomials",
          "url": "/src/Videos/Class_8/class_8_video_4.mp4"
        },
        {
          "title": "Product of a Monomial by a Polynomial",
          "url": "/src/Videos/Class_8/class_8_video_5.mp4"
        }
      ],
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 8,
    "term": "full",
    "no": 4,
    "title": "Geometry",
    "topic": "Geometry",
    "image": "src/cards/geometry.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 8,
    "term": "full",
    "no": 5,
    "title": "Coordinate Geometry",
    "topic": "Geometry",
    "image": "src/cards/geometry.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 8,
    "term": "full",
    "no": 6,
    "title": "Trigonometry",
    "topic": "Trigonometry",
    "image": "src/cards/default.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 8,
    "term": "full",
    "no": 7,
    "title": "Mensuration",
    "topic": "Mensuration",
    "image": "src/cards/mensuration.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 8,
    "term": "full",
    "no": 8,
    "title": "Statistics",
    "topic": "Statistics",
    "image": "src/cards/statistics.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 8,
    "term": "full",
    "no": 9,
    "title": "Probability",
    "topic": "Probability",
    "image": "src/cards/default.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 9,
    "no": 1,
    "title": "Set Language",
    "topic": "Set Language",
    "image": "src/cards/default.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 9,
    "no": 2,
    "title": "Real Numbers",
    "topic": "Number System",
    "image": "src/cards/number-system.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 9,
    "no": 3,
    "title": "Algebra",
    "topic": "Algebra",
    "image": "src/cards/algebra.svg",
    "desc": "",
    "levels": {
      "low": [
        {
          "title": "Remainder Theorem",
          "url": "/src/Videos/Class_9/class_9_video_5.mp4"
        },
        {
          "title": "Factorisation",
          "url": "/src/Videos/Class_9/class_9_video_4.mp4"
        },
        {
          "title": "Consistency of linear equations",
          "url": "/src/Videos/Class_9/class_9_video_1.mp4"
        },
        {
          "title": "Factor theorem",
          "url": "/src/Videos/Class_9/class_9_video_3.mp4"
        },
        {
          "title": "Cross Multiplication",
          "url": "/src/Videos/Class_9/class_9_video_2.mp4"
        }
      ],
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 9,
    "no": 4,
    "title": "Geometry",
    "topic": "Geometry",
    "image": "src/cards/geometry.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 9,
    "no": 5,
    "title": "Coordinate Geometry",
    "topic": "Geometry",
    "image": "src/cards/geometry.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 9,
    "no": 6,
    "title": "Trigonometry",
    "topic": "Trigonometry",
    "image": "src/cards/default.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 9,
    "no": 7,
    "title": "Mensuration",
    "topic": "Mensuration",
    "image": "src/cards/mensuration.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 9,
    "no": 8,
    "title": "Statistics",
    "topic": "Statistics",
    "image": "src/cards/statistics.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  },
  {
    "cls": 9,
    "no": 9,
    "title": "Probability",
    "topic": "Probability",
    "image": "src/cards/default.svg",
    "desc": "",
    "levels": {
      "low": null,
      "medium": null,
      "high": null
    },
    "added": ""
  }
];
/* Workshop carousel: the photos of the Teachers' workshop. Add or change paths here (pictures live in the src folder). */
const WORKSHOP_PHOTOS = ["src/workshop-3.jpg", "/src/workshop-7.jpg", "src/workshop-2.jpg", "src/workshop-4.jpg", "src/workshop-1.jpg", "src/workshop-5.jpg", "src/workshop-6.jpg"];
/* Workshops data: reusable array powering the "Our Workshops" cards and dedicated detail view.
   Add or update workshop entries below without changing HTML or rendering logic.
   Supported fields per workshop:
   - id, title, workshopName (optional), date, venue, participants, resourcePerson, description, additionalInfo (array)
   - sessions: [{ title: "Session 1 – ...", description: "...", topics: ["...", "..."] }]
   - outcomesAndFeedback: single combined array of strings or { label, text } objects
   - materialsUrl: external link URL, local/direct PDF path, { type: "link"|"pdf", url, title, description }, or array of these (stays hidden until set)
   - materials: optional alias for materialsUrl supporting single or multiple link/PDF entries
   - coverImage, galleryImages (array of relative image paths) */
const WORKSHOPS = [
  {
    id: "ai-tools-mathematics-teachers",
    title: "Technical Workshop on AI Tools for Mathematics School Teachers",
    date: "22 August 2026",
    venue: "SASTRA, Srinivasa Ramanujan Centre, Kumbakonam",
    participants: "48 school Mathematics teachers",
    resourcePerson: "Dr. B. Santhi, Dean (SRC)",
    description: "Hands-on training in AI-assisted teaching and Mathematics visualization.",
    additionalInfo: [
      "Conducted at SASTRA, Srinivasa Ramanujan Centre, Kumbakonam.",
      "Training manuals and demonstration videos were shared with participants."
    ],
    sessions: [
      {
        title: "Session 1 – AI Tools for Teaching and Learning",
        topics: [
          "NotebookLM – Learning resource preparation.",
          "Overleaf – Mathematical document creation.",
          "Napkin AI – Visual content generation."
        ]
      },
      {
        title: "Session 2 – Mathematics Visualization",
        topics: [
          "GeoGebra – Interactive visualization of mathematical concepts."
        ]
      },
      {
        title: "Session 3 – Hands-on Training",
        topics: [
          "Participants actively solved complex mathematical problems and visualized dynamic geometric and algebraic concepts using GeoGebra.",
          "Educators utilized NotebookLM to transform course materials into interactive learning resources, including flashcards, infographics, and multiple-choice questions (MCQs).",
          "Participants leveraged LaTeX via Overleaf to design structured, student-ready lecture presentations and professionally formatted question papers."
        ]
      }
    ],
    outcomesAndFeedback: [
      "Enhanced awareness of AI and digital teaching tools.",
      "Gained practical exposure to AI-assisted resource development.",
      "Improved understanding of interactive Mathematics visualization.",
      "Received positive feedback from participating teachers.",
      "Distributed training manuals for continued learning.",
      "Organized a visit to the Ramanujan Mathematics Museum."
    ],
    materialsUrl: [
      {
        type: "pdf",
        url: "manuals/workshop_manuals/workshop1-manual-1.pdf",
        title: "Create Mathematics Teaching Materials (NotebookLM & Overleaf)",
        description: "From source documents to classroom PDFs with NotebookLM and Overleaf — Prof. B. Santhi."
      },
      {
        type: "pdf",
        url: "manuals/workshop_manuals/workshop1-manual-2.pdf",
        title: "NotebookLM Studio for Mathematics Teachers",
        description: "Create classroom resources from one source using NotebookLM Studio — Prof. B. Santhi."
      }
    ],
    coverImage: "src/workshop-3.jpg",
    galleryImages: WORKSHOP_PHOTOS
  },
  {
    id: "nvidia-dgx-spark-workshop",
    title: "Getting Started with NVIDIA DGX Spark: Building and Developing AI & ML Applications",
    workshopName: "Technical Workshop on NVIDIA DGX Spark",
    date: "26 September 2026",
    venue: "SRC Computer Lab, SASTRA Deemed University, Kumbakonam",
    participants: "50 faculty members, 60 research scholars, and technical assistants.",
    resourcePerson: "Dr. R. Rajakumar, Assistant Professor, Department of CSE, SRC.",
    description: "",
    additionalInfo: [],
    sessions: [
      {
        title: "Session 1 – Live Demonstration and Hands-On Training Session for Research Scholars",
        topics: [
          "Introduction to NVIDIA DGX Spark and system connectivity.",
          "Python, Conda, Jupyter Notebook, and GPU-based AI/ML development.",
          "Hands-on implementation of Machine Learning, Computer Vision, ViT, and Swin Transformer models.",
          "LLM development using Ollama and AI application development using Gradio and Streamlit."
        ]
      },
      {
        title: "Session 2 – Live Demonstration and Hands-On Training Session for Faculty Members",
        topics: [
          "Demonstration of DGX Spark architecture, features, and development environment.",
          "Practical training in VS Code, WinSCP, NVIDIA Sync, and programming tools.",
          "AI/ML application development and GPU-supported computing.",
          "Exploration of AI-assisted development and research applications using Ollama and Vibe Coding."
        ]
      }
    ],
    outcomesAndFeedback: [
      "Developed practical familiarity with the NVIDIA DGX Spark platform and its AI/ML development environment.",
      "Gained hands-on experience in GPU-accelerated machine learning and computer vision applications.",
      "Explored the implementation of advanced models, including Vision Transformers (ViT) and Swin Transformers.",
      "Acquired exposure to LLM development using Ollama and AI application development with Gradio and Streamlit.",
      "Improved understanding of development tools such as Python, Conda, Jupyter Notebook, VS Code, and NVIDIA Sync.",
      "Identified opportunities to apply DGX Spark capabilities in academic research, teaching, and AI-based projects."
    ],
    materialsUrl: {
      type: "pdf",
      url: "manuals/workshop_manuals/workshop2-manual-1.pdf",
      title: "NVIDIA DGX Spark User Manual",
      description: "Setup, Configuration, AI Development, and Deployment hands-on manual — Dr. R. Rajakumar."
    },
    coverImage: "src/workshops/workshop-2/workshop-2-pic1.jpg",
    galleryImages: [
      "src/workshops/workshop-2/workshop-2-pic1.jpg",
      "src/workshops/workshop-2/workshop-2-pic2.png",
      "src/workshops/workshop-2/workshop-2-pic3.png"
    ]
  },
  {
    id: "Workshop on AI Tools for Mathematics Teachers",
    title: "Workshop on AI Tools for Mathematics Teachers",
    date: "29 October 2026",
    venue: "Auditorium,SASTRA, Srinivasa Ramanujan Centre, Kumbakonam",
    participants: "100 school Mathematics teachers",
    resourcePerson: "Dr. B. Santhi, Dean (SRC)",
    description: "The workshop provided participating teachers with an opportunity to explore modern digital tools and AI-supported approaches for Mathematics education. Through practical demonstrations and guided activities, participants learned how technology can support lesson preparation, create engaging learning resources, and improve the visualization of mathematical concepts.",
    additionalInfo: [],
    sessions: [
      {
        title: "Session 1 – AI Tools for Teaching and Learning",
        topics: [
          "NotebookLM – Learning resource preparation.",
          "Overleaf – Mathematical document creation.",
          "Napkin AI – Visual content generation."
        ]
      },
      {
        title: "Session 2 – Mathematics Visualization",
        topics: [
          "GeoGebra – Interactive visualization of mathematical concepts."
        ]
      },
      {
        title: "Session 3 – Hands-on Training",
        topics: [
          "Participants actively solved complex mathematical problems and constructed real-time geometric, algebraic, and calculus visualizations to enhance conceptual clarity and analytical modeling.",
          "Participants harnessed NotebookLM to distill dense academic literature and lecture notes into structured study aids—effortlessly generating targeted flashcards, visual infographics, and diagnostic multiple-choice questions (MCQs).",
          "Participants mastered cloud-based LaTeX workflows in Overleaf to author clean, publication-grade lecture presentations (Beamer) and systematically formatted examination question papers."
        ]
      }

      
    ],
    outcomesAndFeedback: [
        "Strengthened participants' understanding of technology-integrated Mathematics teaching",
        "Introduced practical approaches for creating digital learning materials.",
        "Demonstrated how interactive tools can make abstract mathematical concepts easier to understand.",
        "Encouraged teachers to explore AI-powered resources in their classroom practices.",
        "Provided opportunities to observe and experience technology-supported teaching methods.",
        "Received encouraging responses from participants regarding the usefulness of the workshop."
    ],
    materialsUrl: [
      {
        type: "pdf",
        url: "manuals/workshop_manuals/workshop1-manual-1.pdf",
        title: "Create Mathematics Teaching Materials (NotebookLM & Overleaf)",
        description: "From source documents to classroom PDFs with NotebookLM and Overleaf — Prof. B. Santhi."
      },
      {
        type: "pdf",
        url: "manuals/workshop_manuals/workshop1-manual-2.pdf",
        title: "NotebookLM Studio for Mathematics Teachers",
        description: "Create classroom resources from one source using NotebookLM Studio — Prof. B. Santhi."
      }
    ],
    coverImage: "src/workshops/workshop-3/workshop-3-pic1.jpeg",
    galleryImages: [
      "src/workshops/workshop-3/workshop-3-pic2.jpeg",
      "src/workshops/workshop-3/workshop-3-pic3.jpeg",
      "src/workshops/workshop-3/workshop-3-pic4.jpeg",
      "src/workshops/workshop-3/workshop-3-pic5.jpeg",
      "src/workshops/workshop-3/workshop-3-pic6.jpeg",
      "src/workshops/workshop-3/workshop-3-pic7.jpeg",
      "src/workshops/workshop-3/workshop-3-pic8.jpeg",
      "src/workshops/workshop-3/workshop-3-pic9.jpeg",
      "src/workshops/workshop-3/workshop-3-pic10.jpeg"
    ]
  }
];
/* ======================  END OF EDITABLE CONTENT  ====================== */

const $ = s => document.querySelector(s), esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const TBD = '<span class="editable">Content to be added by the MEDHA team.</span>';
let CLASSES = [6, 7, 8, 9];
let CLASS_META = {};
let CHAPTER_MANUALS = {};
let state = { cls: null, term: null, chapter: null };

/* header, logo, footer */
document.querySelectorAll("[data-tagline]").forEach(e => e.textContent = "Mathematics · Classes 6–9");
document.querySelectorAll("[data-logo]").forEach(e => { if (SITE.logoSrc) { e.innerHTML = '<img alt="MEDHA logo" src="' + esc(SITE.logoSrc) + '">' } else e.innerHTML = "∑" });
$("#copy").textContent = SITE.copyright + " Temporary placeholder logo shown until the official logo is added.";
const pBtn = $("#geogebraPracticeBtn");
if (pBtn && SITE.geogebraPracticeUrl) pBtn.href = SITE.geogebraPracticeUrl;
$("#social").innerHTML = SITE.social.length ? "<b>Follow us</b>" + SITE.social.map(s => `<a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.label)}</a>`).join("") : "";
$("#menuBtn").onclick = () => { const n = $("#nav"), o = n.classList.toggle("open"); $("#menuBtn").setAttribute("aria-expanded", o); if (o && window.updateNavIndicator) window.updateNavIndicator(); };
document.querySelectorAll("nav a").forEach(a => a.onclick = () => { $("#nav").classList.remove("open"); $("#menuBtn").setAttribute("aria-expanded", false) });

/* about, vision, contact */
$("#aboutIntro").textContent = ABOUT.intro;
const renderCardContent = d => {
  if (!d) return TBD;
  if (!d.includes("\n")) return `<p class="card-para" style="margin:0">${esc(d)}</p>`;
  const rawLines = d.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const out = [];
  let currentList = null;
  for (const line of rawLines) {
    if (line.startsWith("•")) {
      if (!currentList) {
        currentList = [];
        out.push({ type: "list", items: currentList });
      }
      currentList.push(line);
    } else {
      currentList = null;
      out.push({ type: "para", text: line });
    }
  }
  return out.map(item => {
    if (item.type === "list") {
      return `<ul class="card-list">${item.items.map(l => `<li class="card-bullet">${esc(l)}</li>`).join("")}</ul>`;
    }
    return `<p class="card-para">${esc(item.text)}</p>`;
  }).join("");
};
const block = (i, k) => `<div class="card abcard"><h3 id="ah${k}">${esc(i.t)}</h3><div class="abody" tabindex="0" role="region" aria-labelledby="ah${k}">${renderCardContent(i.d)}</div></div>`;
$("#aboutGrid").innerHTML = ABOUT.items.map(block).join("");
$("#visionGrid").innerHTML = VISION.map((i, k) => `<div class="card vcard"><h3 id="vh${k}">${esc(i.t)}</h3><div class="vbody" tabindex="0" role="region" aria-labelledby="vh${k}">${renderCardContent(i.d)}</div></div>`).join("");
const C = SITE.contact;
const contactIcons = {
  Email: '<svg class="contact-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 7L2 7"/></svg>',
  Phone: '<svg class="contact-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>',
  Institution: '<svg class="contact-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>'
};
$("#contactGrid").innerHTML = [
  ["Email", C.email ? `<a href="mailto:${esc(C.email)}">${esc(C.email)}</a>` : null],
  ["Phone", C.phone ? `<a href="tel:${esc(C.phone)}">${esc(C.phone)}</a>` : null],
  ["Institution", C.institution ? esc(C.institution) + (C.address ? "<br>" + esc(C.address) : "") : null]
].map(([t, v]) => {
  const icon = contactIcons[t] || "";
  const content = v ? `<div class="contact-row"><span class="contact-icon-wrap">${icon}</span><span class="contact-val">${v}</span></div>` : TBD;
  return `<div class="card contact-card"><h3>${t}</h3>${content}</div>`;
}).join("");

/* lessons */
const classNameOf = c => (CLASS_META[c] && CLASS_META[c].name) ? CLASS_META[c].name : ("Class " + c);
const termLabel = (t, c) => {
  if (t === "full") return "Full Syllabus";
  if (!t) return "";
  if (c !== undefined && c !== null && TERM_OPTIONS[c]) {
    const found = TERM_OPTIONS[c].find(o => String(o.id) === String(t));
    if (found && found.label) return found.label;
  }
  return /^\d+$/.test(String(t)) ? "Term " + t : String(t);
};
const label = l => classNameOf(l.cls) + (l.term ? " · " + termLabel(l.term, l.cls) : "");
const levelLabelOf = key => (VIDEO_LEVELS.find(v => v.key === key) || { label: key }).label;
const decodePathSafe = s => {
  let cur = String(s || "");
  for (let i = 0; i < 3; i++) {
    try {
      const dec = decodeURIComponent(cur);
      if (dec === cur) break;
      cur = dec;
    } catch {
      break;
    }
  }
  return cur.replace(/^\/+/, "");
};
const cleanPath = p => {
  if (!p || typeof p !== "string") return p;
  let s = (p.startsWith("/src/") || p.startsWith("/manuals/") || p.startsWith("/videos/")) ? p.slice(1) : p;
  if (s === "src/Videos/Class_6/Class_6_Video4.mp4") return "src/Videos/Class_6/class_6_ Video4.mp4";
  if (s === "src/Videos/Class_7_Term1/Class_7_Term1_Video2.mp4") return "src/Videos/Class_7_Term1/Class7_Term1_Video2.mp4";
  if (s.startsWith("/api/media?") || s.startsWith("api/media?")) {
    try {
      const u = new URL(s.startsWith("/") ? `https://medha.local${s}` : `https://medha.local/${s}`);
      const mp = decodePathSafe(u.searchParams.get("path") || "");
      return mp ? `/api/media?path=${encodeURIComponent(mp)}` : s;
    } catch {}
  }
  if (/\.blob\.vercel-storage\.com\//i.test(s)) {
    try {
      const u = new URL(s);
      const rawP = decodePathSafe(u.pathname);
      return `/api/media?path=${encodeURIComponent(rawP)}`;
    } catch {}
  }
  return s;
};
function normalizeVideoList(entry, chId = "", lvKey = "") {
  if (!entry) return [];
  const arr = Array.isArray(entry) ? entry : [entry];
  return arr.filter(Boolean).map((v, i) => {
    const fallbackId = chId ? `${chId}-${lvKey || "low"}-v${i + 1}` : "";
    if (typeof v === "string") {
      const u = v.trim();
      if (!u) return null;
      return { id: fallbackId, title: `Video ${i + 1}`, url: cleanPath(u), language: "en" };
    }
    if (typeof v === "object" && v) {
      const u = (v.url || v.src || "").trim();
      if (!u) return null;
      return { id: v.id || fallbackId, title: v.title || v.name || `Video ${i + 1}`, url: cleanPath(u), language: normalizeVideoLanguage(v.language) };
    }
    return null;
  }).filter(Boolean);
}
function getLevelVideos(l, levelKey, langKey = null) {
  if (!l) return [];
  const chId = l.id || (l.cls ? `c${l.cls}-${l.term || "direct"}-ch${l.no || 0}` : "");
  let list = [];
  if (l.levels && Object.prototype.hasOwnProperty.call(l.levels, levelKey)) {
    list = normalizeVideoList(l.levels[levelKey], chId, levelKey);
  } else if (!l.levels && levelKey === "low" && l.demo) {
    list = normalizeVideoList(l.demo, chId, levelKey);
  }
  if (langKey === "en" || langKey === "ta") {
    return list.filter(v => normalizeVideoLanguage(v.language) === langKey);
  }
  return list;
}
function getVideos(l) {
  return VIDEO_LEVELS.reduce((all, lv) => all.concat(getLevelVideos(l, lv.key)), []);
}
function normalizeManualList(entry, chId = "", lvKey = "") {
  if (!entry) return [];
  const arr = Array.isArray(entry) ? entry : [entry];
  return arr.filter(Boolean).map((m, i) => {
    const fallbackId = chId ? `${chId}-${lvKey || "low"}-man${i + 1}` : "";
    if (typeof m === "string") {
      const u = m.trim();
      if (!u) return null;
      return { id: fallbackId, title: `GeoGebra Manual ${i + 1}`, description: "", url: cleanPath(u), language: "en", difficultyLevel: lvKey || "low", sizeBytes: 0 };
    }
    if (typeof m === "object" && m) {
      const u = (m.url || m.src || "").trim();
      if (!u) return null;
      return {
        id: m.id || fallbackId,
        title: m.title || m.name || `GeoGebra Manual ${i + 1}`,
        description: m.description ? String(m.description).trim() : "",
        url: cleanPath(u),
        language: normalizeVideoLanguage(m.language),
        difficultyLevel: m.difficultyLevel || lvKey || "low",
        sizeBytes: Number(m.sizeBytes || 0)
      };
    }
    return null;
  }).filter(Boolean);
}
function getLevelManuals(l, levelKey, langKey = null) {
  if (!l || !l.levelManuals) return [];
  const chId = l.id || (l.cls ? `c${l.cls}-${l.term || "direct"}-ch${l.no || 0}` : "");
  const list = Object.prototype.hasOwnProperty.call(l.levelManuals, levelKey)
    ? normalizeManualList(l.levelManuals[levelKey], chId, levelKey)
    : [];
  if (langKey === "en" || langKey === "ta") {
    return list.filter(m => normalizeVideoLanguage(m.language) === langKey);
  }
  return list;
}
function getChapterIntegratedManuals(l) {
  return VIDEO_LEVELS.reduce((all, lv) => all.concat(getLevelManuals(l, lv.key)), []);
}
function formatManualSize(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
const has = l => getVideos(l).length > 0 || getChapterIntegratedManuals(l).length > 0;
const thumbOf = l => l.image || "src/cards/default.svg";
function lessonCard(l, index = 0) {
  const t = thumbOf(l);
  const idx = LESSONS.indexOf(l);
  const isOpen = state.chapter === idx;
  const totalVids = getVideos(l).length;
  const totalMans = getChapterIntegratedManuals(l).length;
  const availLevels = VIDEO_LEVELS.filter(lv => getLevelVideos(l, lv.key).length > 0 || getLevelManuals(l, lv.key).length > 0).length;
  let statusText = "Content coming soon";
  if (availLevels > 0) {
    const kindNote = (totalVids > 0 && totalMans > 0)
      ? "Videos & GeoGebra Manuals"
      : (totalMans > 0 ? "GeoGebra Manuals" : "Videos");
    statusText = `${availLevels} of ${VIDEO_LEVELS.length} level${availLevels === 1 ? "" : "s"} available (${kindNote})`;
  }
  const drawerId = `levels-${idx}-${index}`;
  const delay = (Math.min(index * 0.045, 0.45)).toFixed(3);
  const levelButtons = VIDEO_LEVELS.map(lv => {
    const lvVids = getLevelVideos(l, lv.key);
    const lvMans = getLevelManuals(l, lv.key);
    const available = lvVids.length > 0 || lvMans.length > 0;
    let badge = "Not added yet";
    let statusPrefix = "";
    if (lvVids.length > 0 && lvMans.length > 0) {
      badge = `${lvVids.length} video${lvVids.length === 1 ? "" : "s"} · ${lvMans.length} manual${lvMans.length === 1 ? "" : "s"}`;
      statusPrefix = "▶ ";
    } else if (lvVids.length > 0) {
      badge = lvVids.length > 1 ? `${lvVids.length} videos` : "Available";
      statusPrefix = "▶ ";
    } else if (lvMans.length > 0) {
      badge = `${lvMans.length} manual${lvMans.length === 1 ? "" : "s"}`;
      statusPrefix = "📄 ";
    }
    return `<button type="button" class="level-btn ${available ? "is-available" : "is-unavailable"}" data-level-lesson="${idx}" data-level-key="${lv.key}" aria-label="${esc(lv.label)} for Chapter ${l.no}: ${esc(l.title)} (${badge})"><span class="level-name"><span class="level-dot" aria-hidden="true"></span>${esc(lv.label)}</span><span class="level-status">${statusPrefix}${esc(badge)}</span></button>`;
  }).join("");
  return `<article class="card chapter-card${isOpen ? " is-open" : ""}" data-chapter-idx="${idx}" style="--card-index:${index};animation-delay:${delay}s"><div class="thumb" style="background-image:linear-gradient(180deg,rgba(18,18,43,.18),rgba(18,18,43,.55)),url('${esc(t)}')">${l.duration ? `<span class="dur">${esc(l.duration)}</span>` : ""}</div>
 <div class="cbody"><h3>Chapter ${l.no}: ${esc(l.title)}</h3><p class="chapter-meta">${esc(label(l))}${l.desc ? " · " + esc(l.desc) : ""} · <span class="chapter-avail">${esc(statusText)}</span></p><div class="acts"><button type="button" class="btn sm geo chapter-toggle" data-chapter-toggle="${idx}" aria-expanded="${isOpen}" aria-controls="${drawerId}"><span class="chapter-toggle-label">${isOpen ? "Hide Difficulty Levels" : "Select Difficulty Level"}</span><span class="chapter-caret" aria-hidden="true">▾</span></button></div><div id="${drawerId}" class="level-drawer" aria-hidden="${!isOpen}"><div class="level-drawer-inner"><div class="level-list" role="group" aria-label="Difficulty levels for Chapter ${l.no}: ${esc(l.title)}">${levelButtons}</div></div></div></div></article>`;
}
function getManuals(c, term) {
  let m = MANUALS[c];
  if (m && !Array.isArray(m) && typeof m === "object") {
    m = m[term];
  }
  if (!m) return [];
  if (!Array.isArray(m)) m = [m];
  return m.filter(Boolean).map(item => {
    if (typeof item === "string") {
      const name = item.split("/").pop().replace(/\.pdf$/i, "").replace(/_/g, " ");
      return { title: name, url: cleanPath(item) };
    }
    return { ...item, url: cleanPath(item.url) };
  });
}
function manualCard(c, term, index = 0) {
  const list = getManuals(c, term);
  const cLbl = classNameOf(c);
  const tLbl = termLabel(term, c);
  const name = tLbl ? `${cLbl} · ${tLbl}` : cLbl;
  const btn = list.length
    ? `<button class="btn sm" data-manual="${c}" ${term !== null && term !== undefined ? `data-mterm="${esc(term)}"` : ""}>GeoGebra Manual</button>`
    : `<button class="btn sm" data-missing="manual">GeoGebra Manual</button>`;
  const delay = (Math.min(index * 0.045, 0.45)).toFixed(3);
  const scopeDesc = term === "full" ? `all ${cLbl} chapters` : (term ? `the ${tLbl} chapters of ${cLbl}` : `all ${cLbl} chapters`);
  return `<article class="card manual-card" style="--card-index:${index};animation-delay:${delay}s"><div class="thumb" style="background-image:linear-gradient(180deg,rgba(18,18,43,.18),rgba(18,18,43,.55)),url('src/cards/default.svg')"></div>
 <div class="cbody"><h3>${esc(name)}: GeoGebra Manual</h3><p>Step-by-step GeoGebra manual for ${esc(scopeDesc)}.</p><div class="acts">${btn}</div></div></article>`;
}
function positionResults() {
  const isMobile = window.matchMedia && window.matchMedia("(max-width: 820px)").matches;
  const box = $("#results");
  const tools = $(".tools");
  if (!box || !tools) return;
  const q = $("#q") ? $("#q").value.trim() : "";

  if (isMobile && state.cls && !q) {
    const activeBtn = document.querySelector(`.cls[data-cls="${state.cls}"]`);
    if (activeBtn) {
      if (activeBtn.nextElementSibling !== box && activeBtn.after) {
        activeBtn.after(box);
      }
      return;
    }
  }
  if (tools.nextElementSibling !== box && tools.after) {
    tools.after(box);
  }
}
function renderClasses() {
  const box = $("#results");
  const tools = $(".tools");
  if (box && tools && box.parentElement === $("#classes") && tools.after) {
    tools.after(box);
  }
  $("#classes").innerHTML = CLASSES.map(c => {
    const n = LESSONS.filter(l => l.cls === c).length;
    const opts = TERM_OPTIONS[c];
    const sub = opts && opts.length ? (opts.length > 1 ? ` · ${opts.length} terms` : ` · ${opts[0].label}`) : "";
    return `<button class="cls" data-cls="${c}" aria-pressed="${state.cls === c}"><b>${esc(classNameOf(c))}</b><span>${n} chapter${n === 1 ? "" : "s"}${esc(sub)}</span></button>`;
  }).join("");
  if (window.observeReveals) window.observeReveals();
}
function renderResults() {
  positionResults();
  const q = $("#q").value.trim().toLowerCase(), box = $("#results"); let list, head = "";
  if (q) {
    list = LESSONS.filter(l => (l.title + " " + (l.topic || "") + " " + (l.desc || "") + " " + classNameOf(l.cls) + " " + termLabel(l.term, l.cls)).toLowerCase().includes(q));
    head = `<div class="crumb"><b>${list.length} result${list.length === 1 ? "" : "s"} for “${esc(q)}”</b><button class="btn ghost" id="clr">Clear search</button></div>`;
  }
  else if (state.cls) {
    const cLbl = classNameOf(state.cls);
    head = `<div class="crumb"><button class="btn ghost" id="back">← Back to all classes</button><b>${esc(cLbl)} chapters</b></div>`;
    const opts = TERM_OPTIONS[state.cls];
    if (opts && opts.length) {
      const tabsClass = opts.length === 1 ? "tabs tabs-single" : "tabs";
      head += `<div class="${tabsClass}" role="group" aria-label="Term or syllabus">` + opts.map(o => {
        const count = LESSONS.filter(l => l.cls === state.cls && String(l.term) === String(o.id)).length;
        const active = String(state.term) === String(o.id);
        return `<button type="button" class="tab" data-term="${esc(o.id)}" aria-pressed="${active}"><b>${esc(o.label)}</b><span>${count} chapter${count === 1 ? "" : "s"}</span></button>`;
      }).join("") + `</div>`;
      if (!state.term) {
        const promptText = opts.length === 1
          ? `Select ${opts[0].label} to see the ${cLbl} chapters.`
          : `Select a term to see the ${cLbl} chapters.`;
        box.innerHTML = head + `<div class="empty">${esc(promptText)}</div>`;
        positionResults();
        return;
      }
    }
    list = LESSONS.filter(l => l.cls === state.cls && (!(opts && opts.length) || String(l.term) === String(state.term)));
  } else { box.innerHTML = '<div class="empty">Select a class above to view its chapters.</div>'; positionResults(); return }
  box.innerHTML = head + (list.length ? `<div class="grid">${list.map((l, i) => lessonCard(l, i)).join("")}</div>` : '<div class="empty">No chapters found. Try another word or select a class.</div>');
  positionResults();
  if (window.observeReveals) window.observeReveals();
}
function renderRecent() {
  const r = LESSONS.filter(l => has(l) && l.added).sort((a, b) => b.added.localeCompare(a.added)).slice(0, 4);
  $("#recent").innerHTML = r.length ? r.map((l, i) => lessonCard(l, i)).join("") : '<div class="empty" style="grid-column:1/-1">New lessons will appear here once a manual or demo video link and an “added” date are set in script.js.</div>';
  if (window.observeReveals) window.observeReveals();
}
function toggleChapterCard(card) {
  if (!card) return;
  const grid = card.closest(".grid");
  const idx = +card.dataset.chapterIdx;
  const wasOpen = card.classList.contains("is-open");
  if (grid) {
    grid.querySelectorAll(".chapter-card.is-open").forEach(other => {
      other.classList.remove("is-open");
      const ob = other.querySelector(".chapter-toggle");
      if (ob) {
        ob.setAttribute("aria-expanded", "false");
        const lbl = ob.querySelector(".chapter-toggle-label");
        if (lbl) lbl.textContent = "Select Difficulty Level";
      }
      const od = other.querySelector(".level-drawer");
      if (od) od.setAttribute("aria-hidden", "true");
    });
  }
  if (!wasOpen) {
    card.classList.add("is-open");
    const btn = card.querySelector(".chapter-toggle");
    if (btn) {
      btn.setAttribute("aria-expanded", "true");
      const lbl = btn.querySelector(".chapter-toggle-label");
      if (lbl) lbl.textContent = "Hide Difficulty Levels";
    }
    const drawer = card.querySelector(".level-drawer");
    if (drawer) drawer.setAttribute("aria-hidden", "false");
    state.chapter = idx;
    if (window.MEDHA_TRACKER) window.MEDHA_TRACKER.trackChapterOpen(LESSONS[idx]);
  } else {
    state.chapter = null;
  }
}
document.addEventListener("click", e => {
  const lvBtn = e.target.closest(".level-btn");
  if (lvBtn) {
    openVideoModal(+lvBtn.dataset.levelLesson, lvBtn.dataset.levelKey);
    return;
  }
  const trackManualLink = e.target.closest("a[data-manual-track]");
  if (trackManualLink && window.MEDHA_TRACKER) {
    const lessonIdx = Number(trackManualLink.dataset.manualLesson);
    const l = LESSONS[lessonIdx];
    const lvKey = trackManualLink.dataset.manualLevel || "low";
    const mId = trackManualLink.dataset.manualId || "";
    const mLang = trackManualLink.dataset.manualLang || "en";
    const manuals = getLevelManuals(l, lvKey, mLang);
    const mObj = manuals.find(x => String(x.id) === String(mId)) || { id: mId, language: mLang };
    if (trackManualLink.dataset.manualTrack === "download") {
      window.MEDHA_TRACKER.trackManualDownload(l, lvKey, mObj);
    } else {
      window.MEDHA_TRACKER.trackManualOpen(l, lvKey, mObj);
    }
  }
  const t = e.target.closest("button");
  if (t) {
    if (t.dataset.cls) {
      const c = +t.dataset.cls;
      const opening = state.cls !== c;
      state.cls = opening ? c : null;
      state.term = null;
      state.chapter = null;
      $("#q").value = "";
      renderClasses();
      renderResults();
      if (opening && window.MEDHA_TRACKER) window.MEDHA_TRACKER.trackClassOpen(c);
      return;
    }
    if (t.dataset.term) {
      const raw = t.dataset.term;
      const nextTerm = /^\d+$/.test(raw) ? +raw : raw;
      const changing = state.term !== nextTerm;
      state.term = nextTerm;
      state.chapter = null;
      renderResults();
      if (changing && state.cls && window.MEDHA_TRACKER) window.MEDHA_TRACKER.trackTermOpen(state.cls, nextTerm);
      return;
    }
    if (t.id === "back") { state.cls = null; state.term = null; state.chapter = null; renderClasses(); renderResults(); return; }
    if (t.id === "clr") { $("#q").value = ""; state.chapter = null; renderResults(); return; }
    if (t.dataset.chapterToggle !== undefined) { toggleChapterCard(t.closest(".chapter-card")); return; }
    if (t.dataset.manual) { const mRaw = t.dataset.mterm; openManuals(+t.dataset.manual, mRaw ? (/^\d+$/.test(mRaw) ? +mRaw : mRaw) : null); return; }
    if (t.dataset.playLesson !== undefined && t.dataset.playVideo !== undefined) { playChapterVideo(+t.dataset.playLesson, +t.dataset.playVideo, t.dataset.playLevel, t.dataset.playLang); return; }
    if (t.dataset.switchLang !== undefined) { openVideoModal(+t.dataset.langLesson, t.dataset.langLevel, t.dataset.switchLang); return; }
    if (t.dataset.missing) { openMissing(t.dataset.missing); return; }
    return;
  }
  const card = e.target.closest(".chapter-card");
  if (card && !e.target.closest(".level-drawer") && !e.target.closest("a")) {
    toggleChapterCard(card);
  }
});
$("#q").addEventListener("input", () => { state.chapter = null; renderResults(); });

/* dialogs */
const dlg = $("#dlg");
$("#dx").onclick = () => dlg.close();
dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close() });
function clearDialogVideoElement() {
  const v = dlg.querySelector("video");
  if (v && typeof v.pause === "function") {
    v.pause();
    v.removeAttribute("src");
    if (typeof v.load === "function") v.load();
  }
}
dlg.addEventListener("close", () => {
  if (window.MEDHA_TRACKER) window.MEDHA_TRACKER.stopActiveVideo("modal_close");
  clearDialogVideoElement();
  $("#dm").innerHTML = "";
  $("#dd").innerHTML = "";
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && dlg.open) dlg.close();
});
function renderVideoPlayer(url, title) {
  const raw = cleanPath(String(url || "").trim());
  const gdMatch = raw.match(/^https?:\/\/drive\.google\.com\/file\/d\/([^/?#]+)/i);
  if (gdMatch) {
    const embedUrl = `https://drive.google.com/file/d/${gdMatch[1]}/preview`;
    return `<div class="player"><iframe src="${esc(embedUrl)}" title="${esc(title || "Video Player")}" allow="autoplay; fullscreen" allowfullscreen></iframe></div>`;
  }
  const ytMatch = raw.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{6,})/i);
  if (ytMatch) {
    const embedUrl = `https://www.youtube.com/embed/${ytMatch[1]}`;
    return `<div class="player"><iframe src="${esc(embedUrl)}" title="${esc(title || "Video Player")}" allow="autoplay; fullscreen; encrypted-media" allowfullscreen></iframe></div>`;
  }
  return `<div class="player player-video"><video src="${esc(raw)}" controls autoplay playsinline preload="metadata"></video><div class="video-status-overlay" role="status" aria-live="polite"><span class="video-spinner" aria-hidden="true"></span><span class="video-status-text">Loading video...</span></div><div class="video-error-box" hidden><div class="video-error-msg">Unable to load this video. Please try again.</div><button type="button" class="btn sm video-retry-btn" data-retry-video="1">Retry</button></div></div>`;
}
function attachVideoUiLifecycle(containerEl, url) {
  if (!containerEl) return;
  const videoEl = containerEl.querySelector("video");
  if (!videoEl || typeof videoEl.addEventListener !== "function") return;
  const statusWrap = containerEl.querySelector(".video-status-overlay");
  const statusTxt = containerEl.querySelector(".video-status-text");
  const errorBox = containerEl.querySelector(".video-error-box");
  const errorMsg = containerEl.querySelector(".video-error-msg");
  const retryBtn = containerEl.querySelector("[data-retry-video]");
  const updateActiveChoiceLabel = txt => {
    const badge = document.querySelector("#dd .video-choice.active [data-now-playing-status]");
    if (badge) badge.textContent = txt;
  };
  let stallTimer = null;
  const clearStallTimer = () => { if (stallTimer) { clearTimeout(stallTimer); stallTimer = null; } };
  const showStatus = text => {
    if (errorBox) errorBox.hidden = true;
    if (statusTxt) statusTxt.textContent = text;
    if (statusWrap) statusWrap.hidden = false;
  };
  const hideStatus = () => {
    clearStallTimer();
    if (statusWrap) statusWrap.hidden = true;
  };
  const showError = msg => {
    clearStallTimer();
    if (statusWrap) statusWrap.hidden = true;
    if (errorMsg) errorMsg.textContent = msg;
    if (errorBox) errorBox.hidden = false;
    updateActiveChoiceLabel("Unavailable");
  };

  videoEl.addEventListener("loadstart", () => {
    showStatus("Loading video...");
    updateActiveChoiceLabel("Loading…");
  });
  videoEl.addEventListener("loadedmetadata", () => {
    if (videoEl.readyState >= 2) hideStatus();
  });
  videoEl.addEventListener("canplay", () => {
    hideStatus();
  });
  videoEl.addEventListener("playing", () => {
    hideStatus();
    if (errorBox) errorBox.hidden = true;
    updateActiveChoiceLabel("Now Playing ●");
  });
  videoEl.addEventListener("waiting", () => {
    if (!videoEl.paused && !videoEl.ended) showStatus("Buffering video...");
  });
  videoEl.addEventListener("stalled", () => {
    if (errorBox && !errorBox.hidden) return;
    if (videoEl.networkState === 3) {
      showError("Unable to load this video. Please try again.");
      return;
    }
    showStatus("Buffering video...");
    clearStallTimer();
    stallTimer = setTimeout(() => {
      if (videoEl.readyState === 0 || videoEl.networkState === 3) {
        showError("Unable to load this video. Please try again.");
      }
    }, 10000);
  });
  videoEl.addEventListener("error", async () => {
    const code = videoEl.error ? Number(videoEl.error.code || 0) : 0;
    let message = "Unable to load this video. Please try again.";
    if (code === 3) {
      message = "This video format is not supported by your browser.";
    } else if (code === 4 && typeof fetch === "function" && typeof window !== "undefined" && window.location && window.location.protocol !== "file:") {
      try {
        const probe = await fetch(url, { method: "HEAD" });
        if (probe && probe.ok) {
          message = "This video format is not supported by your browser.";
        }
      } catch {}
    }
    showError(message);
  });
  if (retryBtn) {
    retryBtn.onclick = () => {
      showStatus("Loading video...");
      updateActiveChoiceLabel("Loading…");
      videoEl.src = cleanPath(url);
      if (typeof videoEl.load === "function") videoEl.load();
      if (typeof videoEl.play === "function") {
        const p = videoEl.play();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
    };
  }
  if (typeof videoEl.load === "function") {
    try { videoEl.load(); } catch {}
  }
}
function renderLanguageTabsHtml(idx, levelKey, activeLang, enCount, taCount) {
  const counts = { en: enCount, ta: taCount };
  return `<div class="lang-tabs" role="tablist" aria-label="Content Language">${VIDEO_LANGUAGES.map(lang => {
    const active = lang.key === activeLang;
    return `<button type="button" role="tab" aria-selected="${active}" class="lang-tab${active ? " active" : ""}" data-switch-lang="${lang.key}" data-lang-lesson="${idx}" data-lang-level="${esc(levelKey)}">${esc(lang.label)} (${counts[lang.key] || 0})</button>`;
  }).join("")}</div>`;
}
function renderManualsSectionHtml(lessonIdx, l, levelKey, manuals) {
  if (!manuals || !manuals.length) return "";
  const pdfIconSvg = '<svg class="manual-pdf-ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>';
  return `
    <section class="manuals-section" aria-label="GeoGebra Manuals">
      <div class="manuals-section-head">
        <h4>GeoGebra Manuals</h4>
        <span class="manuals-count">${manuals.length} ${manuals.length === 1 ? "Manual" : "Manuals"}</span>
      </div>
      <div class="manuals-list">
        ${manuals.map(m => {
          const viewUrl = cleanPath(m.url);
          const dlUrl = viewUrl.startsWith("/api/media?") ? `${viewUrl}&download=1` : viewUrl;
          const fileNameSlug = `${String(m.title || "geogebra-manual").replace(/[^\w.-]+/g, "_")}.pdf`;
          const sizeStr = formatManualSize(m.sizeBytes);
          const langNorm = normalizeVideoLanguage(m.language);
          return `
            <div class="manual-row">
              <div class="manual-row-main">
                <span class="manual-row-icon" aria-hidden="true">${pdfIconSvg}</span>
                <div class="manual-row-text">
                  <div class="manual-row-title">${esc(m.title)}${sizeStr ? ` <span class="manual-row-size">${esc(sizeStr)}</span>` : ""}</div>
                  ${m.description ? `<div class="manual-row-desc">${esc(m.description)}</div>` : ""}
                </div>
              </div>
              <div class="manual-row-actions">
                <a class="btn sm manual-row-btn" href="${esc(viewUrl)}" target="_blank" rel="noopener noreferrer" data-manual-track="open" data-manual-lesson="${lessonIdx}" data-manual-level="${esc(levelKey)}" data-manual-id="${esc(m.id)}" data-manual-lang="${esc(langNorm)}">View Manual ↗</a>
                <a class="btn sm ghost manual-row-btn" href="${esc(dlUrl)}" download="${esc(fileNameSlug)}" data-manual-track="download" data-manual-lesson="${lessonIdx}" data-manual-level="${esc(levelKey)}" data-manual-id="${esc(m.id)}" data-manual-lang="${esc(langNorm)}">Download Manual</a>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    </section>
  `;
}
function pickDefaultModalLang(enVids, taVids, enMans, taMans, langOverride = null) {
  if (langOverride) return normalizeVideoLanguage(langOverride);
  if (enVids.length > 0 || enMans.length > 0) return "en";
  if (taVids.length > 0 || taMans.length > 0) return "ta";
  return "en";
}
function openVideoModal(idx, levelKey = "low", langOverride = null) {
  if (window.MEDHA_TRACKER) window.MEDHA_TRACKER.stopActiveVideo(langOverride ? "switch_language" : "open_modal");
  clearDialogVideoElement();
  const l = LESSONS[idx];
  if (!l) return;
  const lvName = levelLabelOf(levelKey);
  const allVids = getLevelVideos(l, levelKey);
  const enVids = allVids.filter(v => normalizeVideoLanguage(v.language) === "en");
  const taVids = allVids.filter(v => normalizeVideoLanguage(v.language) === "ta");
  const enMans = getLevelManuals(l, levelKey, "en");
  const taMans = getLevelManuals(l, levelKey, "ta");

  const activeLang = pickDefaultModalLang(enVids, taVids, enMans, taMans, langOverride);
  const langInfo = videoLangInfo(activeLang);
  const vids = activeLang === "ta" ? taVids : enVids;
  const mans = activeLang === "ta" ? taMans : enMans;
  const tabsHtml = renderLanguageTabsHtml(idx, levelKey, activeLang, enVids.length + enMans.length, taVids.length + taMans.length);
  const manualsHtml = renderManualsSectionHtml(idx, l, levelKey, mans);

  if (vids.length > 0 && !langOverride && vids.length === 1) {
    playChapterVideo(idx, 0, levelKey, activeLang);
    return;
  }

  $("#dt").textContent = `${label(l)} · Chapter ${l.no}: ${l.title} — ${lvName} · ${langInfo.label}`;
  $("#dm").innerHTML = "";

  if (!vids.length && !mans.length) {
    const emptyMsg = activeLang === "ta"
      ? `${lvName} (${langInfo.label}) காணொளிகள் மற்றும் GeoGebra கையேடுகள் விரைவில் கிடைக்கும்.`
      : `No videos or GeoGebra Manuals are available yet for ${lvName} (${langInfo.displayLabel}).`;
    $("#dd").innerHTML = `${tabsHtml}<div class="lang-empty-msg">${esc(emptyMsg)}</div>`;
    if (!dlg.open) dlg.showModal();
    return;
  }

  if (!vids.length && mans.length) {
    $("#dd").innerHTML = `${tabsHtml}${manualsHtml}`;
    if (!dlg.open) dlg.showModal();
    return;
  }

  $("#dd").innerHTML = `
    ${tabsHtml}
    <p style="margin:0 0 12px;color:var(--muted);font-size:.92rem">${esc(lvName)} (${esc(langInfo.label)}) has ${vids.length} demo video${vids.length === 1 ? "" : "s"}. Select a video to play:</p>
    <div class="video-list" style="display:flex;flex-direction:column;gap:10px">
      ${vids.map((v, i) => `
        <button type="button" class="btn sm video-choice" data-play-lesson="${idx}" data-play-level="${esc(levelKey)}" data-play-lang="${activeLang}" data-play-video="${i}" style="text-align:left;display:flex;align-items:center;justify-content:space-between;cursor:pointer">
          <span>▶ ${esc(v.title)}</span>
          <span style="font-size:.82rem;font-weight:600;opacity:.85">Play Video ↗</span>
        </button>
      `).join("")}
    </div>
    ${manualsHtml}
  `;
  if (!dlg.open) dlg.showModal();
}
function playChapterVideo(lessonIdx, videoIdx, levelKey = "low", langOverride = null) {
  if (window.MEDHA_TRACKER) window.MEDHA_TRACKER.stopActiveVideo("switch_video");
  clearDialogVideoElement();
  const l = LESSONS[lessonIdx];
  if (!l) return;
  const lvName = levelLabelOf(levelKey);
  const allVids = getLevelVideos(l, levelKey);
  const enVids = allVids.filter(v => normalizeVideoLanguage(v.language) === "en");
  const taVids = allVids.filter(v => normalizeVideoLanguage(v.language) === "ta");
  const enMans = getLevelManuals(l, levelKey, "en");
  const taMans = getLevelManuals(l, levelKey, "ta");

  const activeLang = pickDefaultModalLang(enVids, taVids, enMans, taMans, langOverride);
  const langInfo = videoLangInfo(activeLang);
  const vids = activeLang === "ta" ? taVids : enVids;
  const mans = activeLang === "ta" ? taMans : enMans;
  const current = vids[videoIdx];
  if (!current) return;

  const tabsHtml = renderLanguageTabsHtml(lessonIdx, levelKey, activeLang, enVids.length + enMans.length, taVids.length + taMans.length);
  const manualsHtml = renderManualsSectionHtml(lessonIdx, l, levelKey, mans);
  $("#dt").textContent = `${label(l)} · Chapter ${l.no}: ${l.title} — ${lvName} · ${langInfo.label} — ${current.title}`;
  $("#dm").innerHTML = renderVideoPlayer(current.url, current.title);
  const mountedVideo = $("#dm").querySelector("video");
  if (!dlg.open) dlg.showModal();
  $("#dd").innerHTML = `
    ${tabsHtml}
    <p style="margin:0 0 10px;color:var(--muted);font-size:.88rem">Available ${esc(lvName)} ${esc(langInfo.displayLabel)} videos for this chapter:</p>
    <div class="video-list" style="display:flex;flex-direction:column;gap:8px">
      ${vids.map((v, i) => `
        <button type="button" class="btn sm video-choice${i === videoIdx ? " active" : ""}" data-play-lesson="${lessonIdx}" data-play-level="${esc(levelKey)}" data-play-lang="${activeLang}" data-play-video="${i}" style="text-align:left;display:flex;align-items:center;justify-content:space-between;cursor:pointer">
          <span>${i === videoIdx ? "▶" : "▷"} ${esc(v.title)}</span>
          <span ${i === videoIdx ? 'data-now-playing-status="1"' : ""} style="font-size:.82rem;font-weight:${i === videoIdx ? "800" : "600"};opacity:.9">${i === videoIdx ? (mountedVideo ? "Loading…" : "Now Playing ●") : "Switch Video"}</span>
        </button>
      `).join("")}
    </div>
    ${manualsHtml}
  `;
  attachVideoUiLifecycle($("#dm"), current.url);
  if (window.MEDHA_TRACKER) {
    window.MEDHA_TRACKER.trackVideoClick(l, levelKey, current);
    window.MEDHA_TRACKER.attachVideoWatch(mountedVideo, l, levelKey, current);
  }
}
function renderManualDialog(heading, list) {
  $("#dt").textContent = heading;
  $("#dm").innerHTML = "";
  $("#dd").innerHTML = list.length
    ? `<p style="margin:0 0 12px;color:var(--muted);font-size:.92rem">Select a manual to open it in the PDF viewer:</p><div style="display:flex;flex-direction:column;gap:10px">${list.map(m => `<a class="btn sm" href="${esc(cleanPath(m.url))}" target="_blank" rel="noopener" style="text-align:left;display:flex;align-items:center;justify-content:space-between"><span>📄 ${esc(m.title)}</span><span style="font-size:.82rem;font-weight:600;opacity:.85">Open PDF ↗</span></a>`).join("")}</div>`
    : `<div class="empty">No manuals available for this class.</div>`;
  dlg.showModal();
}
function openChapterManuals(idx) {
  const l = LESSONS[idx];
  if (!l || !l.id) return;
  const list = CHAPTER_MANUALS[l.id] || [];
  renderManualDialog(`${label(l)} · Chapter ${l.no}: ${l.title} – Manual`, list);
}
function openManuals(c, term) {
  const cLbl = classNameOf(c);
  const tLbl = termLabel(term, c);
  const name = tLbl ? `${cLbl} · ${tLbl}` : cLbl;
  renderManualDialog(`${name}: GeoGebra Manual`, getManuals(c, term));
}
function openMissing(k) {
  $("#dt").textContent = k === "manual" ? "GeoGebra Manual" : "GeoGebra Demo Video";
  $("#dm").innerHTML = `<div class="player"><div><b>${k === "manual" ? "PDF not added yet" : "Link not added yet"}</b><br>${k === "manual" ? "Put this class's PDF in the manuals folder and set its path in MANUALS in script.js." : "Paste the video link for this chapter in script.js."}</div></div>`;
  $("#dd").innerHTML = "";
  dlg.showModal();
}
(function initWorkshops() {
  const box = $("#gal");
  if (!box || !Array.isArray(WORKSHOPS)) return;

  let activeWorkshopId = null;

  const getWorkshopPhotos = w => (Array.isArray(w?.galleryImages) ? w.galleryImages : [])
    .map(p => cleanPath(String(p || "").trim()))
    .filter(Boolean);

  const isValidHttpUrl = u => /^https?:\/\//i.test(String(u || "").trim());

  const normalizeMaterialUrl = rawUrl => {
    let s = String(rawUrl || "").trim();
    if (!s || /^(?:javascript|vbscript|data):/i.test(s)) return "";
    if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !isValidHttpUrl(s)) return "";
    s = cleanPath(s);
    if (s.startsWith("/manuals/")) s = s.slice(1);
    return s;
  };

  const isPdfMaterialUrl = u => /\.pdf$/i.test(String(u || "").split("#")[0].split("?")[0]);

  const derivePdfTitle = u => {
    const base = (String(u || "").split("#")[0].split("?")[0].split("/").pop() || "").replace(/\.pdf$/i, "");
    try {
      return decodeURIComponent(base).replace(/[_-]+/g, " ").trim() || "Workshop Material (PDF)";
    } catch {
      return base.replace(/[_-]+/g, " ").trim() || "Workshop Material (PDF)";
    }
  };

  const normalizeMaterialEntry = entry => {
    if (!entry) return null;
    const isObj = typeof entry === "object" && !Array.isArray(entry);
    const rawUrl = isObj ? (entry.url || entry.src || entry.href || entry.file || entry.path || "") : entry;
    if (typeof rawUrl !== "string") return null;
    const url = normalizeMaterialUrl(rawUrl);
    if (!url) return null;

    const explicitType = isObj ? String(entry.type || "").trim().toLowerCase() : "";
    let type = "";
    if (explicitType === "pdf") {
      type = "pdf";
    } else if (explicitType === "link" || explicitType === "url" || explicitType === "external") {
      type = "link";
    } else if (isPdfMaterialUrl(url)) {
      type = "pdf";
    } else if (isValidHttpUrl(url)) {
      type = "link";
    } else {
      return null;
    }

    const title = isObj ? String(entry.title || entry.name || entry.label || "").trim() : "";
    const desc = isObj ? String(entry.description || entry.desc || entry.note || "").trim() : "";

    if (type === "pdf") {
      return {
        type: "pdf",
        url,
        title: title || derivePdfTitle(url),
        description: desc || "Open or download the PDF workshop manual."
      };
    }

    const isDrive = /drive\.google\.com/i.test(url);
    return {
      type: "link",
      url,
      title,
      description: desc || (isDrive
        ? "Access workshop slides, manuals, and reference materials on Google Drive."
        : "Access external workshop slides, resources, and reference materials.")
    };
  };

  const getWorkshopMaterials = w => {
    if (!w) return [];
    const sources = [w.materials, w.material, w.materialsUrl];
    const items = [];
    const seen = new Set();
    for (const src of sources) {
      if (!src) continue;
      const list = Array.isArray(src) ? src : [src];
      for (const entry of list) {
        const item = normalizeMaterialEntry(entry);
        if (item && !seen.has(item.url)) {
          seen.add(item.url);
          items.push(item);
        }
      }
    }
    return items;
  };

  function renderCards() {
    const cardsHtml = WORKSHOPS.map((w, index) => {
      const photos = getWorkshopPhotos(w);
      const cover = cleanPath((w.coverImage || "").trim()) || photos[0] || "";
      const isSelected = activeWorkshopId === w.id;
      const delay = (Math.min(index * 0.06, 0.36)).toFixed(3);
      const metaBits = [w.date, w.venue].map(v => String(v || "").trim()).filter(Boolean);
      const subtitle = metaBits.length
        ? metaBits.join(" · ")
        : (photos.length ? `${photos.length} workshop photograph${photos.length === 1 ? "" : "s"}` : "Workshop details");

      const coverHtml = cover
        ? `<img src="${esc(cover)}" alt="${esc(w.title)} cover photograph" ${index > 0 ? 'loading="lazy"' : ""}>`
        : `<div class="workshop-cover-placeholder" aria-hidden="true"><span>Workshop Cover</span></div>`;

      const photoBadge = photos.length
        ? `<span class="workshop-photo-badge">${photos.length} Photo${photos.length === 1 ? "" : "s"}</span>`
        : "";

      return `<article class="card workshop-card${isSelected ? " is-selected" : ""}" data-workshop-id="${esc(w.id)}" style="--card-index:${index};animation-delay:${delay}s">
        <div class="workshop-cover">${coverHtml}${photoBadge}</div>
        <div class="cbody">
          <h3>${esc(w.title)}</h3>
          <p class="workshop-card-meta">${esc(subtitle)}</p>
          <div class="acts">
            <button type="button" class="btn sm workshop-open-btn" data-workshop-open="${esc(w.id)}" aria-expanded="${isSelected}">
              <span>${isSelected ? "Hide Details" : "View Details"}</span>
              <span aria-hidden="true">${isSelected ? "▴" : "→"}</span>
            </button>
          </div>
        </div>
      </article>`;
    }).join("");

    return `<div class="workshop-grid">${cardsHtml}</div><div id="workshopDetail" class="workshop-detail" hidden></div>`;
  }

  function renderInfoSection(w, photos) {
    const workshopName = String(w.workshopName || "").trim();
    const dateText = String(w.date || "").trim();
    const venueText = String(w.venue || "").trim();
    const participantsText = String(w.participants || "").trim();
    const resourcePersonText = String(w.resourcePerson || "").trim();
    const descText = String(w.description || "").trim();
    const extraInfo = Array.isArray(w.additionalInfo) ? w.additionalInfo.map(s => String(s || "").trim()).filter(Boolean) : [];

    const infoRows = [
      workshopName ? ["Workshop Name", workshopName] : null,
      dateText ? ["Date", dateText] : null,
      venueText ? ["Venue", venueText] : null,
      participantsText ? ["Participants", participantsText] : null,
      resourcePersonText ? ["Resource Person", resourcePersonText] : null
    ].filter(Boolean);

    const infoGridHtml = infoRows.length
      ? `<dl class="wdetail-info-grid">${infoRows.map(([k, v]) => `<div class="wdetail-info-item"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`
      : "";

    const extraInfoHtml = extraInfo.length
      ? `<div class="wdetail-extra">
          <h5 class="wdetail-subhead">Additional Information</h5>
          <ul class="wdetail-bullets">${extraInfo.map(pt => `<li>${esc(pt)}</li>`).join("")}</ul>
        </div>`
      : "";

    return `<div class="wdetail-info">
      <h3 class="wdetail-title">${esc(w.title)}</h3>
      ${descText ? `<p class="wdetail-desc">${esc(descText)}</p>` : ""}
      ${infoGridHtml}
      ${extraInfoHtml}
      ${(!infoRows.length && !descText && !extraInfo.length && photos.length) ? `<div class="wdetail-meta"><span class="wdetail-meta-pill"><strong>Photos:</strong> ${photos.length}</span></div>` : ""}
    </div>`;
  }

  function renderSessionsSection(w) {
    const sessions = Array.isArray(w.sessions) ? w.sessions.filter(Boolean) : [];
    const countBadge = sessions.length
      ? `<span class="wdetail-count">${sessions.length} Session${sessions.length === 1 ? "" : "s"}</span>`
      : `<span class="wdetail-status-muted">To be added</span>`;

    if (!sessions.length) {
      return `<section class="wdetail-section is-empty" aria-labelledby="ws-sessions-head">
        <div class="wdetail-sec-head"><h4 id="ws-sessions-head">Workshop Sessions</h4>${countBadge}</div>
      </section>`;
    }

    const itemsHtml = sessions.map((s, idx) => {
      const obj = typeof s === "string" ? { title: s } : s;
      const numLabel = String(obj.number || obj.no || "").trim();
      const heading = String(obj.title || obj.heading || obj.name || `Session ${idx + 1}`).trim();
      const subHeading = obj.heading && obj.heading !== heading ? obj.heading : "";
      const desc = String(obj.description || obj.desc || "").trim();
      const topics = Array.isArray(obj.topics || obj.activities || obj.items)
        ? (obj.topics || obj.activities || obj.items).filter(Boolean)
        : [];
      const isOpen = true;
      const panelId = `wsession-body-${idx}`;

      return `<div class="wsession-card${isOpen ? " is-open" : ""}">
        <button type="button" class="wsession-trigger" data-wsession-toggle aria-expanded="${isOpen}" aria-controls="${panelId}">
          <span class="wsession-title-wrap">
            ${numLabel ? `<span class="wsession-num">${esc(numLabel)}</span>` : ""}
            <span class="wsession-heading">${esc(heading)}</span>
          </span>
          <span class="wsession-caret" aria-hidden="true">▾</span>
        </button>
        <div id="${panelId}" class="wsession-drawer" aria-hidden="${!isOpen}">
          <div class="wsession-drawer-inner">
            ${subHeading ? `<h5 class="wsession-sub">${esc(subHeading)}</h5>` : ""}
            ${desc ? `<p class="wsession-desc">${esc(desc)}</p>` : ""}
            ${topics.length ? `<ul class="wsession-topics">${topics.map(tp => `<li>${esc(tp)}</li>`).join("")}</ul>` : ""}
          </div>
        </div>
      </div>`;
    }).join("");

    return `<section class="wdetail-section" aria-labelledby="ws-sessions-head">
      <div class="wdetail-sec-head"><h4 id="ws-sessions-head">Workshop Sessions</h4>${countBadge}</div>
      <div class="wsession-list">${itemsHtml}</div>
    </section>`;
  }

  function renderOutcomesAndFeedbackSection(w) {
    const rawList = Array.isArray(w.outcomesAndFeedback)
      ? w.outcomesAndFeedback
      : [
          ...(Array.isArray(w.outcomes) ? w.outcomes : []),
          ...(Array.isArray(w.feedback) ? w.feedback : [])
        ];
    const items = rawList.filter(Boolean);

    if (!items.length) {
      return `<section class="wdetail-section is-empty" aria-labelledby="ws-of-head">
        <div class="wdetail-sec-head"><h4 id="ws-of-head">Workshop Outcomes &amp; Feedback</h4><span class="wdetail-status-muted">To be added</span></div>
      </section>`;
    }

    const listHtml = `<ul class="wof-combined-list">${items.map(item => {
      if (typeof item === "string") {
        return `<li class="wof-combined-item">${esc(item)}</li>`;
      }
      const label = String(item.label || item.category || item.author || "").trim();
      const text = String(item.text || item.quote || item.description || item.title || "").trim();
      return `<li class="wof-combined-item">${label ? `<strong>${esc(label)}:</strong> ` : ""}${esc(text)}</li>`;
    }).join("")}</ul>`;

    return `<section class="wdetail-section" aria-labelledby="ws-of-head">
      <div class="wdetail-sec-head"><h4 id="ws-of-head">Workshop Outcomes &amp; Feedback</h4><span class="wdetail-count">${items.length} Highlight${items.length === 1 ? "" : "s"}</span></div>
      <div class="wof-combined-box">${listHtml}</div>
    </section>`;
  }

  function renderMaterialsSection(w) {
    const items = getWorkshopMaterials(w);
    if (!items.length) return "";

    const bodyHtml = items.map(item => {
      if (item.type === "pdf") {
        return `<div class="wmaterials-row wmaterials-row-pdf">
          <div class="wmaterials-pdf-head">
            <div class="wmaterials-info">
              <strong class="wmaterials-title">${esc(item.title)}</strong>
              <p class="wmaterials-note">${esc(item.description)}</p>
            </div>
            <a class="btn wmaterials-btn" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">Open PDF ↗</a>
          </div>
          <p class="wmaterials-pdf-fallback"><a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">Open PDF separately ↗</a> · <a href="${esc(item.url)}" download>Download PDF ↓</a></p>
        </div>`;
      }

      const btnLabel = items.length > 1 || item.title ? "Open Link ↗" : "View Workshop Materials ↗";
      return `<div class="wmaterials-row">
        <div class="wmaterials-info">
          ${item.title ? `<strong class="wmaterials-title">${esc(item.title)}</strong>` : ""}
          <p class="wmaterials-note">${esc(item.description)}</p>
          <a class="wmaterials-link" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.url)}</a>
        </div>
        <a class="btn wmaterials-btn" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${btnLabel}</a>
      </div>`;
    }).join("");

    return `<section class="wdetail-section" aria-labelledby="ws-mat-head">
      <div class="wdetail-sec-head"><h4 id="ws-mat-head">Workshop Materials</h4></div>
      <div class="wmaterials-list">${bodyHtml}</div>
    </section>`;
  }

  function renderPhotoGallerySection(w) {
    const photos = getWorkshopPhotos(w);
    const countBadge = photos.length
      ? `<span class="wdetail-count">${photos.length} Photo${photos.length === 1 ? "" : "s"}</span>`
      : `<span class="wdetail-status-muted">Photos to be added</span>`;

    if (!photos.length) {
      return `<section class="wdetail-section is-empty" aria-labelledby="ws-gal-head">
        <div class="wdetail-sec-head"><h4 id="ws-gal-head">Workshop Photo Gallery</h4>${countBadge}</div>
      </section>`;
    }

    return `<section class="wdetail-section" aria-labelledby="ws-gal-head">
      <div class="wdetail-sec-head"><h4 id="ws-gal-head">Workshop Photo Gallery</h4>${countBadge}</div>
      <div class="wgal-grid">${photos.map((src, idx) => `
        <button type="button" class="wgal-item" data-wphoto-workshop="${esc(w.id)}" data-wphoto-idx="${idx}" aria-label="Enlarge ${esc(w.title)} photograph ${idx + 1} of ${photos.length}">
          <img src="${esc(src)}" alt="${esc(w.title)} photograph ${idx + 1} of ${photos.length}" loading="lazy">
          <span class="wgal-zoom" aria-hidden="true">⤢</span>
        </button>
      `).join("")}</div>
    </section>`;
  }

  function renderDetail(w) {
    const detailEl = $("#workshopDetail");
    if (!detailEl) return;
    if (!w) {
      detailEl.hidden = true;
      detailEl.innerHTML = "";
      return;
    }

    const photos = getWorkshopPhotos(w);
    detailEl.innerHTML = `
      <div class="wdetail-panel" role="region" aria-label="${esc(w.title)} details">
        <div class="wdetail-topbar">
          <span class="wdetail-kicker">Workshop Information</span>
          <div class="wdetail-nav-actions">
            <button type="button" class="btn ghost sm wdetail-back-btn" data-close-workshop>← Back to Workshops</button>
            <button type="button" class="wdetail-x" data-close-workshop aria-label="Close workshop details">✕</button>
          </div>
        </div>

        ${renderInfoSection(w, photos)}
        ${renderSessionsSection(w)}
        ${renderOutcomesAndFeedbackSection(w)}
        ${renderMaterialsSection(w)}
        ${renderPhotoGallerySection(w)}

        <div class="wdetail-footer">
          <button type="button" class="btn ghost sm wdetail-back-btn" data-close-workshop>← Back to Workshops</button>
        </div>
      </div>
    `;
    detailEl.hidden = false;
  }

  function syncCardSelection() {
    box.querySelectorAll(".workshop-card").forEach(card => {
      const isSelected = card.dataset.workshopId === activeWorkshopId;
      card.classList.toggle("is-selected", isSelected);
      const btn = card.querySelector(".workshop-open-btn");
      if (btn) {
        btn.setAttribute("aria-expanded", String(isSelected));
        btn.innerHTML = `<span>${isSelected ? "Hide Details" : "View Details"}</span><span aria-hidden="true">${isSelected ? "▴" : "→"}</span>`;
      }
    });
  }

  function openWorkshop(id, shouldScroll = true) {
    const nextId = activeWorkshopId === id ? null : id;
    activeWorkshopId = nextId;
    syncCardSelection();
    const selected = WORKSHOPS.find(w => w.id === activeWorkshopId) || null;
    renderDetail(selected);
    const detailEl = $("#workshopDetail");
    if (selected && shouldScroll && detailEl) {
      detailEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  function openWorkshopPhoto(workshopId, photoIdx) {
    const w = WORKSHOPS.find(item => item.id === workshopId);
    if (!w) return;
    const photos = getWorkshopPhotos(w);
    if (!photos.length) return;
    const idx = ((photoIdx % photos.length) + photos.length) % photos.length;
    const src = photos[idx];

    $("#dt").textContent = `${w.title} – Photo ${idx + 1} of ${photos.length}`;
    $("#dm").innerHTML = `<div class="wlightbox-stage"><img class="wlightbox-img" src="${esc(src)}" alt="${esc(w.title)} photograph ${idx + 1} of ${photos.length}"></div>`;
    $("#dd").innerHTML = photos.length > 1
      ? `<div class="wlightbox-bar">
          <button type="button" class="btn ghost sm" data-wphoto-workshop="${esc(w.id)}" data-wphoto-idx="${idx - 1}">← Previous</button>
          <span class="wlightbox-counter">Photo ${idx + 1} of ${photos.length}</span>
          <button type="button" class="btn ghost sm" data-wphoto-workshop="${esc(w.id)}" data-wphoto-idx="${idx + 1}">Next →</button>
        </div>`
      : `<p style="margin:0;color:var(--muted);font-size:.9rem">${esc(w.title)}</p>`;
    if (!dlg.open) dlg.showModal();
  }

  box.innerHTML = renderCards();

  box.addEventListener("click", e => {
    const closeBtn = e.target.closest("[data-close-workshop]");
    if (closeBtn) {
      activeWorkshopId = null;
      syncCardSelection();
      renderDetail(null);
      const grid = box.querySelector(".workshop-grid");
      if (grid) grid.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }

    const photoBtn = e.target.closest("[data-wphoto-workshop]");
    if (photoBtn) {
      openWorkshopPhoto(photoBtn.dataset.wphotoWorkshop, +photoBtn.dataset.wphotoIdx);
      return;
    }

    const sessionBtn = e.target.closest("[data-wsession-toggle]");
    if (sessionBtn) {
      const card = sessionBtn.closest(".wsession-card");
      if (card) {
        const nextOpen = !card.classList.contains("is-open");
        card.classList.toggle("is-open", nextOpen);
        sessionBtn.setAttribute("aria-expanded", String(nextOpen));
        const drawer = card.querySelector(".wsession-drawer");
        if (drawer) drawer.setAttribute("aria-hidden", String(!nextOpen));
      }
      return;
    }

    const openBtn = e.target.closest("[data-workshop-open]");
    if (openBtn) {
      openWorkshop(openBtn.dataset.workshopOpen);
      return;
    }

    const card = e.target.closest(".workshop-card");
    if (card && !e.target.closest("a")) {
      openWorkshop(card.dataset.workshopId);
    }
  });

  dlg.addEventListener("click", e => {
    const navBtn = e.target.closest("[data-wphoto-workshop]");
    if (navBtn) {
      openWorkshopPhoto(navBtn.dataset.wphotoWorkshop, +navBtn.dataset.wphotoIdx);
    }
  });

  document.addEventListener("keydown", e => {
    if (!dlg.open) return;
    const stage = dlg.querySelector(".wlightbox-stage");
    if (!stage) return;
    if (e.key === "ArrowLeft") {
      const prevBtn = dlg.querySelector(".wlightbox-bar button:first-child");
      if (prevBtn) prevBtn.click();
    } else if (e.key === "ArrowRight") {
      const nextBtn = dlg.querySelector(".wlightbox-bar button:last-child");
      if (nextBtn) nextBtn.click();
    }
  });
})();

/* ---- Light / dark theme: follows the device setting until the visitor chooses; the choice is remembered ---- */
(function theme() {
  const root = document.documentElement, btn = $("#themeBtn"), mq = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
  const saved = () => { try { const t = localStorage.getItem("medha-theme"); return t === "dark" || t === "light" ? t : null } catch (e) { return null } };
  function apply(t) {
    root.setAttribute("data-theme", t);
    const dark = t === "dark", msg = dark ? "Switch to light mode" : "Switch to dark mode";
    btn.setAttribute("aria-pressed", dark); btn.setAttribute("aria-label", msg); btn.title = msg;
    btn.firstElementChild.textContent = dark ? "☀" : "☾";
  }
  apply(root.getAttribute("data-theme") === "dark" ? "dark" : "light");
  btn.addEventListener("click", () => {
    const t = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    apply(t); try { localStorage.setItem("medha-theme", t) } catch (e) { }
  });
  if (mq) (mq.addEventListener ? mq.addEventListener("change", e => { if (!saved()) apply(e.matches ? "dark" : "light") }) : mq.addListener(e => { if (!saved()) apply(e.matches ? "dark" : "light") }));
})();
renderClasses(); renderResults(); renderRecent();

/* ---- File-based CMS integration: dynamically load published content from data/content.json ---- */
(function loadDynamicContent() {
  if (typeof fetch !== "function") return;

  const isPublished = item => !item || !item.status || item.status === "published";
  const byOrder = (a, b) => ((a.order ?? 9999) - (b.order ?? 9999)) || ((a.no ?? 9999) - (b.no ?? 9999));

  function applyContentData(data) {
    if (!data || !Array.isArray(data.classes) || !Array.isArray(data.chapters)) return;

    const pubClasses = data.classes.filter(isPublished).slice().sort(byOrder);
    if (pubClasses.length) {
      CLASSES = pubClasses.map(c => c.cls);
      const nextMeta = {};
      pubClasses.forEach(c => { nextMeta[c.cls] = c; });
      CLASS_META = nextMeta;
      const maxCls = Math.max(...CLASSES);
      if (maxCls > 9) {
        document.querySelectorAll("[data-tagline]").forEach(e => { e.textContent = `Mathematics · Classes 6–${maxCls}`; });
      }
    }

    const nextTerms = {};
    if (Array.isArray(data.terms)) {
      data.terms.filter(isPublished).slice().sort(byOrder).forEach(t => {
        if (!nextTerms[t.cls]) nextTerms[t.cls] = [];
        nextTerms[t.cls].push({ id: t.termKey, label: t.label });
      });
    }
    TERM_OPTIONS = nextTerms;

    const mapLevelVideos = arr => {
      if (!Array.isArray(arr)) return arr || null;
      const pub = arr.filter(isPublished).slice().sort(byOrder);
      return pub.length ? pub.map(v => ({ id: v.id || "", title: v.title, url: v.url, language: normalizeVideoLanguage(v.language) })) : null;
    };
    const mapLevelManuals = (arr, lvKey) => {
      if (!Array.isArray(arr)) return [];
      return arr.filter(isPublished).slice().sort(byOrder).map(m => ({
        id: m.id || "",
        title: m.title,
        description: m.description || "",
        url: m.url,
        language: normalizeVideoLanguage(m.language),
        difficultyLevel: m.difficultyLevel || lvKey,
        sizeBytes: Number(m.sizeBytes || 0)
      }));
    };

    LESSONS = data.chapters.filter(isPublished).slice().sort(byOrder).map(ch => ({
      id: ch.id,
      cls: ch.cls,
      term: ch.termKey === undefined ? null : ch.termKey,
      no: ch.no,
      title: ch.title,
      topic: ch.topic || "",
      image: ch.image || "src/cards/default.svg",
      desc: ch.desc || "",
      added: ch.added || "",
      levels: {
        low: mapLevelVideos(ch.levels && ch.levels.low),
        medium: mapLevelVideos(ch.levels && ch.levels.medium),
        high: mapLevelVideos(ch.levels && ch.levels.high)
      },
      levelManuals: {
        low: mapLevelManuals(ch.levelManuals && ch.levelManuals.low, "low"),
        medium: mapLevelManuals(ch.levelManuals && ch.levelManuals.medium, "medium"),
        high: mapLevelManuals(ch.levelManuals && ch.levelManuals.high, "high")
      }
    }));

    const nextManuals = {};
    const nextChapterManuals = {};
    if (Array.isArray(data.manuals)) {
      data.manuals.filter(isPublished).slice().sort(byOrder).forEach(m => {
        if (m.chapterId) {
          if (!nextChapterManuals[m.chapterId]) nextChapterManuals[m.chapterId] = [];
          nextChapterManuals[m.chapterId].push({ title: m.title, url: m.url });
          return;
        }
        const cls = m.cls;
        if (m.termKey !== null && m.termKey !== undefined && m.termKey !== "") {
          if (!nextManuals[cls] || Array.isArray(nextManuals[cls])) {
            const existing = Array.isArray(nextManuals[cls]) ? nextManuals[cls] : [];
            nextManuals[cls] = {};
            if (existing.length && nextTerms[cls] && nextTerms[cls][0]) {
              nextManuals[cls][nextTerms[cls][0].id] = existing;
            }
          }
          if (!nextManuals[cls][m.termKey]) nextManuals[cls][m.termKey] = [];
          nextManuals[cls][m.termKey].push({ title: m.title, url: m.url });
        } else {
          if (!nextManuals[cls]) nextManuals[cls] = [];
          if (Array.isArray(nextManuals[cls])) {
            nextManuals[cls].push({ title: m.title, url: m.url });
          } else {
            if (!nextManuals[cls].default) nextManuals[cls].default = [];
            nextManuals[cls].default.push({ title: m.title, url: m.url });
          }
        }
      });
    }
    MANUALS = nextManuals;
    CHAPTER_MANUALS = nextChapterManuals;

    if (state.cls !== null && !CLASSES.includes(state.cls)) {
      state.cls = null;
      state.term = null;
      state.chapter = null;
    }
    renderClasses();
    renderResults();
    renderRecent();
    window.__MEDHA_DATA_SOURCE__ = "content.json";
    window.__MEDHA_PUBLISHED_AT__ = data.publishedAt || "";
  }

  window.MEDHA_APPLY_CONTENT = applyContentData;

  fetch("data/content.json?v=" + Date.now(), { cache: "no-store" })
    .then(res => (res.ok ? res.json() : null))
    .then(data => { if (data) applyContentData(data); })
    .catch(() => { /* fallback embedded data remains active (e.g. offline/file://) */ });
})();

/* ---- Scroll progress bar & active navigation highlight ---- */
(function scrollAndNav() {
  const bar = document.getElementById("scrollProgress");
  const ind = document.getElementById("navIndicator");
  const navLinks = Array.from(document.querySelectorAll("#nav a"));
  const sectionIds = ["home", "about", "lessons", "gallery", "contact"];
  const sections = sectionIds.map(id => document.getElementById(id)).filter(Boolean);

  function moveIndicator(activeLink) {
    if (!ind || !activeLink) {
      if (ind) ind.style.opacity = "0";
      return;
    }
    const isMobile = window.matchMedia && window.matchMedia("(max-width: 820px)").matches;
    if (isMobile) {
      ind.style.transform = `translateY(${activeLink.offsetTop}px)`;
      ind.style.height = `${activeLink.offsetHeight}px`;
      ind.style.width = "";
    } else {
      ind.style.transform = `translateX(${activeLink.offsetLeft}px)`;
      ind.style.width = `${activeLink.offsetWidth}px`;
      ind.style.height = "";
    }
    ind.style.opacity = "1";
  }

  function setActive(id) {
    let activeLink = null;
    navLinks.forEach(a => {
      const match = a.getAttribute("href") === `#${id}`;
      a.classList.toggle("active", match);
      if (match) {
        a.setAttribute("aria-current", "page");
        activeLink = a;
      } else {
        a.removeAttribute("aria-current");
      }
    });
    moveIndicator(activeLink);
  }

  window.updateNavIndicator = () => {
    const active = document.querySelector("#nav a.active");
    if (active) moveIndicator(active);
  };

  function update() {
    const docEl = document.documentElement;
    const scrollTop = window.scrollY || docEl.scrollTop || 0;
    const scrollHeight = docEl.scrollHeight - docEl.clientHeight;

    // 1. Scroll progress: 0% at top, 100% at bottom
    if (bar) {
      const p = scrollHeight > 0 ? (scrollTop / scrollHeight) * 100 : 0;
      bar.style.width = Math.min(100, Math.max(0, p)) + "%";
    }

    // 2. Active section detection
    if (!sections.length) return;

    // Bottom boundary: if scrolled near bottom, highlight Contact
    if (scrollHeight > 0 && scrollTop >= scrollHeight - 50) {
      setActive("contact");
      return;
    }

    // Top boundary: if near top, highlight Home
    if (scrollTop < 100) {
      setActive("home");
      return;
    }

    // Header offset so section highlights as it crosses into view under sticky header
    const offset = 140;
    let currentId = "home";
    for (const sec of sections) {
      if (scrollTop + offset >= sec.offsetTop) {
        currentId = sec.id;
      }
    }
    setActive(currentId);
  }

  // IntersectionObserver for smooth detection across modern browsers
  if ("IntersectionObserver" in window) {
    const obs = new window.IntersectionObserver(() => {
      update();
    }, {
      rootMargin: "-20% 0px -60% 0px",
      threshold: [0, 0.25, 0.5, 0.75]
    });
    sections.forEach(s => obs.observe(s));
  }

  let ticking = false;
  function onScroll() {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(() => {
        update();
        ticking = false;
      });
    }
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", () => {
    onScroll();
    positionResults();
    if (window.updateNavIndicator) window.updateNavIndicator();
  }, { passive: true });

  // Update active state immediately when clicking a nav link
  navLinks.forEach(a => {
    a.addEventListener("click", () => {
      const href = a.getAttribute("href");
      if (href && href.startsWith("#")) {
        setActive(href.slice(1));
      }
    });
  });

  update();
})();

/* ---- Scroll-to-Reveal Animations ---- */
(function initScrollReveals() {
  if (!("IntersectionObserver" in window)) return;
  document.documentElement.classList.add("js-reveal");

  // Mark static section headings & intros with reveal classes
  document.querySelectorAll("section h2, section .lead").forEach(el => {
    el.classList.add("reveal-header");
  });

  const revealObs = new window.IntersectionObserver((entries, obs) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-revealed");
        obs.unobserve(entry.target);
      }
    });
  }, {
    rootMargin: "0px 0px -30px 0px",
    threshold: 0.1
  });

  function observeReveals() {
    const targets = document.querySelectorAll(
      "#home, .reveal-header:not(.is-revealed), .cls:not(.is-revealed), .card:not(.is-revealed), .manual-card:not(.is-revealed), .car:not(.is-revealed), .practice-eyebrow:not(.is-revealed), .practice-actions:not(.is-revealed), .practice-frame:not(.is-revealed), footer:not(.is-revealed)"
    );
    targets.forEach(el => revealObs.observe(el));
  }

  window.observeReveals = observeReveals;
  observeReveals();
})();

/* ---- Self-Hosted Internal Analytics & Video Watch Tracker (5-Minute Client Batching) ---- */
(function initMedhaTracker() {
  const ANON_KEY = "medha_anon_id";
  const SESSION_VISIT_KEY = "medha_visit_day";
  const QUEUE_STORAGE_KEY = "medha_analytics_queue_v1";
  const MAX_QUEUE_ITEMS = 100;
  const MAX_BATCH_SEND = 50;
  const WATCH_TICK_GRANULARITY_SEC = 5;

  function resolveBatchIntervalMs() {
    if (typeof window !== "undefined" && Number(window.MEDHA_ANALYTICS_BATCH_MS) >= 5000) {
      return Number(window.MEDHA_ANALYTICS_BATCH_MS);
    }
    return 5 * 60 * 1000; // Default 5 minutes (300,000 ms)
  }

  const state = {
    visitorId: "",
    activeVideoSession: null,
    seqCounter: 0,
    visitRecordedInMemory: false,
    inFlightBatch: false,
    backoffLevel: 0,
    nextRetryAt: 0,
    flushTimer: null,
    lastError: null,
    lastSyncedAt: null
  };

  function randomToken(len = 16) {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let out = "";
    try {
      if (typeof crypto !== "undefined" && crypto.getRandomValues) {
        const arr = new Uint8Array(len);
        crypto.getRandomValues(arr);
        for (let i = 0; i < len; i++) out += chars[arr[i] % chars.length];
        return out;
      }
    } catch {}
    for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  function getOrCreateVisitorId() {
    if (state.visitorId) return state.visitorId;
    try {
      const existing = localStorage.getItem(ANON_KEY);
      if (existing && /^[A-Za-z0-9_-]{8,96}$/.test(existing)) {
        state.visitorId = existing;
        return existing;
      }
      const generated = "m_" + randomToken(18);
      localStorage.setItem(ANON_KEY, generated);
      state.visitorId = generated;
      return generated;
    } catch {
      state.visitorId = "m_" + randomToken(18);
      return state.visitorId;
    }
  }

  function nextEventId(prefix) {
    state.seqCounter += 1;
    return `${prefix}_${Date.now()}_${state.seqCounter}_${randomToken(6)}`;
  }

  function sanitizeVideoSlug(str) {
    return String(str || "video").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }

  function resolveChapterId(lesson) {
    return lesson.id || `c${lesson.cls}-${lesson.term || "direct"}-ch${lesson.no}`;
  }

  function resolveVideoId(lesson, levelKey, videoObj) {
    const chId = resolveChapterId(lesson);
    return (videoObj && videoObj.id) || `${chId}-${levelKey || "low"}-${sanitizeVideoSlug(videoObj && videoObj.title)}`;
  }

  function normalizeLang(lang) {
    return String(lang || "").trim().toLowerCase() === "ta" ? "ta" : "en";
  }

  function getAnalyticsBase() {
    if (typeof window !== "undefined" && window.MEDHA_ANALYTICS_API_BASE) {
      return String(window.MEDHA_ANALYTICS_API_BASE).replace(/\/+$/, "");
    }
    if (typeof document !== "undefined" && document.querySelector) {
      const m = document.querySelector('meta[name="medha-analytics-api"]');
      if (m && m.content) return String(m.content).trim().replace(/\/+$/, "");
    }
    return "/api/analytics";
  }

  function istDayString(date = new Date()) {
    return new Date(date.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  let memoryQueueFallback = [];

  function readPendingQueue() {
    try {
      const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
      if (!raw) return memoryQueueFallback.slice();
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.events)) return [];
      memoryQueueFallback = parsed.events.slice(-MAX_QUEUE_ITEMS);
      return memoryQueueFallback.slice();
    } catch {
      return memoryQueueFallback.slice();
    }
  }

  function writePendingQueue(events) {
    const bounded = Array.isArray(events) ? events.slice(-MAX_QUEUE_ITEMS) : [];
    memoryQueueFallback = bounded;
    try {
      const payload = { events: bounded };
      let encoded = JSON.stringify(payload);
      while (encoded.length > 48 * 1024 && payload.events.length > 1) {
        payload.events.shift();
        encoded = JSON.stringify(payload);
      }
      localStorage.setItem(QUEUE_STORAGE_KEY, encoded);
    } catch {}
  }

  function enqueueEvent(action, payload, meta = {}) {
    if (typeof window !== "undefined" && window.location && window.location.protocol === "file:") return;
    const queue = readPendingQueue();
    const nowIso = new Date().toISOString();

    // Aggregate repeated watch-time deltas for the same active video session before sending
    if (action === "watch-time") {
      const existing = queue.find(ev =>
        ev && ev.action === "watch-time" &&
        ev.sessionId === payload.sessionId &&
        !ev._lockedBatchId
      );
      if (existing) {
        existing.watchSeconds = Math.min(1800, Number(((existing.watchSeconds || 0) + (payload.watchSeconds || 0)).toFixed(1)));
        if (payload.isNewSession) existing.isNewSession = true;
        if (payload.completed) existing.completed = true;
        existing.ts = nowIso;
        writePendingQueue(queue);
        return;
      }
    }

    const item = Object.assign({}, payload, {
      action,
      ts: nowIso,
      eventId: payload.eventId || nextEventId(action.slice(0, 3))
    });
    if (meta.visitDay) item._visitDay = meta.visitDay;
    queue.push(item);
    writePendingQueue(queue);
  }

  function flushQueue(useBeacon = false) {
    if (typeof window !== "undefined" && window.location && window.location.protocol === "file:") return Promise.resolve({ skipped: true });
    if (state.inFlightBatch && !useBeacon) return Promise.resolve({ busy: true });
    if (!useBeacon && state.nextRetryAt > Date.now()) return Promise.resolve({ backingOff: true });

    const queue = readPendingQueue();
    if (!queue.length) return Promise.resolve({ empty: true });

    const slice = queue.slice(0, MAX_BATCH_SEND);
    // Assign stable per-chunk batchId on queue items so retries on transient failures stay idempotent!
    const batchId = slice[0]._lockedBatchId || `b_${Date.now()}_${randomToken(10)}`;
    const sentIds = new Set();
    let confirmVisitDay = "";
    const wireEvents = slice.map(ev => {
      ev._lockedBatchId = batchId;
      sentIds.add(ev.eventId);
      if (ev.action === "visit" && ev._visitDay) confirmVisitDay = ev._visitDay;
      const clean = Object.assign({}, ev);
      delete clean._lockedBatchId;
      delete clean._visitDay;
      return clean;
    });
    writePendingQueue(queue);

    const url = `${getAnalyticsBase()}/batch`;
    const bodyStr = JSON.stringify({ batchId, events: wireEvents });

    if (useBeacon) {
      let beaconAccepted = false;
      if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
        try {
          const blob = typeof Blob === "function" ? new Blob([bodyStr], { type: "application/json" }) : bodyStr;
          beaconAccepted = navigator.sendBeacon(url, blob);
        } catch {}
      }
      if (beaconAccepted) {
        // Optimistic keep-until-ack is safest; mark visitDay only via fetch ACK when alive, never blind-drop
        return Promise.resolve({ ok: true, beacon: true });
      }
      if (typeof fetch !== "function") return Promise.resolve({ ok: false });
      try {
        fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: bodyStr,
          keepalive: true,
          credentials: "same-origin"
        }).then(res => {
          if (res && res.ok) {
            const cur = readPendingQueue().filter(ev => !sentIds.has(ev.eventId));
            writePendingQueue(cur);
            if (confirmVisitDay) { try { sessionStorage.setItem(SESSION_VISIT_KEY, confirmVisitDay); } catch {} }
            state.backoffLevel = 0;
            state.nextRetryAt = 0;
            state.lastSyncedAt = Date.now();
          }
        }).catch(() => {});
      } catch {}
      return Promise.resolve({ keepalive: true });
    }

    if (typeof fetch !== "function") return Promise.resolve({ ok: false });
    state.inFlightBatch = true;
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: bodyStr,
      credentials: "same-origin"
    }).then(res => {
      if (res && res.ok) {
        const cur = readPendingQueue().filter(ev => !sentIds.has(ev.eventId));
        writePendingQueue(cur);
        if (confirmVisitDay) {
          try { sessionStorage.setItem(SESSION_VISIT_KEY, confirmVisitDay); } catch {}
        }
        state.backoffLevel = 0;
        state.nextRetryAt = 0;
        state.lastError = null;
        state.lastSyncedAt = Date.now();
        return { ok: true, sent: wireEvents.length };
      }
      const status = res ? res.status : 0;
      const retryHdr = res && res.headers && typeof res.headers.get === "function" ? Number(res.headers.get("Retry-After")) : 0;
      state.backoffLevel = Math.min(5, state.backoffLevel + 1);
      const expMs = Math.min(300000, 15000 * (2 ** (state.backoffLevel - 1)));
      const hdrMs = Number.isFinite(retryHdr) && retryHdr > 0 ? retryHdr * 1000 : 0;
      state.nextRetryAt = Date.now() + Math.max(expMs, hdrMs);
      state.lastError = { action: "batch", status, ts: Date.now() };
      return { ok: false, status };
    }).catch(err => {
      state.backoffLevel = Math.min(5, state.backoffLevel + 1);
      state.nextRetryAt = Date.now() + Math.min(300000, 15000 * (2 ** (state.backoffLevel - 1)));
      state.lastError = { action: "batch", message: (err && err.message) || "network error", ts: Date.now() };
      return { ok: false, error: state.lastError.message };
    }).finally(() => {
      state.inFlightBatch = false;
    });
  }

  function recordVisit() {
    if (state.visitRecordedInMemory) return;
    const visitorId = getOrCreateVisitorId();
    const day = istDayString();
    let alreadyCounted = false;
    try {
      alreadyCounted = sessionStorage.getItem(SESSION_VISIT_KEY) === day;
    } catch {}
    state.visitRecordedInMemory = true;
    const queue = readPendingQueue();
    const alreadyQueued = queue.some(ev => ev.action === "visit" && ev._visitDay === day);
    if (alreadyCounted || alreadyQueued) return;
    enqueueEvent("visit", {
      visitorId,
      countVisit: true,
      pageView: true,
      eventId: nextEventId("vis")
    }, { visitDay: day });
  }

  function trackClassOpen(cls) {
    if (!cls && cls !== 0) return;
    enqueueEvent("class", {
      cls: Number(cls),
      classId: `class-${cls}`,
      eventId: nextEventId("cls")
    });
  }

  function trackTermOpen(cls, termKey) {
    if ((!cls && cls !== 0) || termKey === null || termKey === undefined) return;
    enqueueEvent("term", {
      cls: Number(cls),
      termKey: String(termKey),
      eventId: nextEventId("trm")
    });
  }

  function trackChapterOpen(lesson) {
    if (!lesson) return;
    enqueueEvent("chapter", {
      chapterId: resolveChapterId(lesson),
      cls: Number(lesson.cls),
      termKey: lesson.term !== undefined && lesson.term !== null ? String(lesson.term) : "direct",
      eventId: nextEventId("ch")
    });
  }

  function trackVideoClick(lesson, levelKey, videoObj) {
    if (!lesson || !videoObj) return;
    enqueueEvent("video-click", {
      videoId: resolveVideoId(lesson, levelKey, videoObj),
      chapterId: resolveChapterId(lesson),
      cls: Number(lesson.cls),
      termKey: lesson.term !== undefined && lesson.term !== null ? String(lesson.term) : "direct",
      difficultyLevel: levelKey || "low",
      language: normalizeLang(videoObj.language),
      eventId: nextEventId("vc")
    });
  }

  function resolveManualId(lesson, levelKey, manualObj) {
    const chId = resolveChapterId(lesson);
    return (manualObj && manualObj.id) || `${chId}-${levelKey || "low"}-man-${sanitizeVideoSlug(manualObj && manualObj.title)}`;
  }

  function trackManualOpen(lesson, levelKey, manualObj) {
    if (!lesson || !manualObj) return;
    enqueueEvent("manual-open", {
      manualId: resolveManualId(lesson, levelKey, manualObj),
      chapterId: resolveChapterId(lesson),
      cls: Number(lesson.cls),
      termKey: lesson.term !== undefined && lesson.term !== null ? String(lesson.term) : "direct",
      difficultyLevel: levelKey || "low",
      language: normalizeLang(manualObj.language),
      eventId: nextEventId("mo")
    });
  }

  function trackManualDownload(lesson, levelKey, manualObj) {
    if (!lesson || !manualObj) return;
    enqueueEvent("manual-download", {
      manualId: resolveManualId(lesson, levelKey, manualObj),
      chapterId: resolveChapterId(lesson),
      cls: Number(lesson.cls),
      termKey: lesson.term !== undefined && lesson.term !== null ? String(lesson.term) : "direct",
      difficultyLevel: levelKey || "low",
      language: normalizeLang(manualObj.language),
      eventId: nextEventId("md")
    });
  }

  function defaultVideoSender(_action, payload, useBeacon = false) {
    enqueueEvent("watch-time", payload);
    if (useBeacon) {
      flushQueue(true);
    }
  }

  function createVideoSession(videoEl, meta, nowFn = () => Date.now(), senderFn = defaultVideoSender) {
    const isCustomSender = senderFn !== defaultVideoSender;
    const threshold = isCustomSender ? 10 : WATCH_TICK_GRANULARITY_SEC;
    const sess = {
      el: videoEl,
      meta,
      sessionId: `vs_${Date.now()}_${randomToken(10)}`,
      started: false,
      completed: false,
      sentCompleted: false,
      buffering: false,
      seeking: false,
      stopped: false,
      segmentStartMs: null,
      unflushedSec: 0,
      totalActiveSec: 0,
      batchSeq: 0,
      sentSessionStart: false
    };

    function isHidden() {
      return typeof document !== "undefined" && Boolean(document.hidden);
    }

    function canAccumulate(includePausedOrEnded) {
      if (sess.stopped || sess.completed || sess.segmentStartMs === null || sess.seeking || sess.buffering || isHidden()) {
        return false;
      }
      if (!includePausedOrEnded && (videoEl.paused || videoEl.ended)) {
        return false;
      }
      return true;
    }

    function settleClock(includePausedOrEnded = false) {
      if (!canAccumulate(includePausedOrEnded)) {
        sess.segmentStartMs = null;
        return;
      }
      const now = nowFn();
      const rawDt = (now - sess.segmentStartMs) / 1000;
      sess.segmentStartMs = now;
      if (!Number.isFinite(rawDt) || rawDt <= 0) return;
      const boundedDt = Math.min(rawDt, 2.5);
      const rate = Number(videoEl.playbackRate || 1);
      const safeRate = (Number.isFinite(rate) && rate >= 0.5 && rate <= 2.5) ? rate : 1;
      const watched = boundedDt * safeRate;
      sess.unflushedSec += watched;
      sess.totalActiveSec += watched;
    }

    function flushBatch(force = false, useBeacon = false) {
      const whole = Math.floor(sess.unflushedSec);
      const needSessionAnnouncement = sess.started && !sess.sentSessionStart;
      const needCompleted = sess.completed && !sess.sentCompleted;
      if (!needSessionAnnouncement && !needCompleted && whole < (force ? 1 : threshold)) {
        return;
      }
      const toSend = whole > 0 ? whole : 0;
      if (toSend > 0) {
        sess.unflushedSec = Math.max(0, sess.unflushedSec - toSend);
      }
      const isNewSession = needSessionAnnouncement;
      if (isNewSession) sess.sentSessionStart = true;
      const completedFlag = needCompleted;
      if (completedFlag) sess.sentCompleted = true;

      const seq = sess.batchSeq;
      sess.batchSeq += 1;

      senderFn("watch-time", Object.assign({}, sess.meta, {
        sessionId: sess.sessionId,
        batchSeq: seq,
        isNewSession,
        completed: completedFlag,
        watchSeconds: toSend
      }), useBeacon);
    }

    const onPlay = () => {
      if (sess.stopped || sess.completed || sess.seeking || isHidden()) return;
      sess.buffering = false;
      if (!sess.started) {
        sess.started = true;
        sess.segmentStartMs = nowFn();
        flushBatch(true, false);
      } else if (sess.segmentStartMs === null) {
        sess.segmentStartMs = nowFn();
      }
    };

    const onWaiting = () => {
      if (sess.stopped) return;
      settleClock(false);
      sess.buffering = true;
      sess.segmentStartMs = null;
    };

    const onSeeking = () => {
      if (sess.stopped) return;
      settleClock(false);
      sess.seeking = true;
      sess.segmentStartMs = null;
    };

    const onSeeked = () => {
      if (sess.stopped) return;
      sess.seeking = false;
      if (sess.started && !sess.buffering && !videoEl.paused && !videoEl.ended && !isHidden()) {
        sess.segmentStartMs = nowFn();
      }
    };

    const onTimeUpdate = () => {
      if (sess.stopped || sess.completed) return;
      if (!sess.seeking && !sess.buffering && !videoEl.paused && !videoEl.ended && !isHidden()) {
        if (!sess.started) {
          sess.started = true;
          sess.segmentStartMs = nowFn();
          flushBatch(true, false);
          return;
        }
        if (sess.segmentStartMs === null) sess.segmentStartMs = nowFn();
        else settleClock(false);
        flushBatch(false, false);
      }
    };

    const onPause = () => {
      if (sess.stopped || sess.completed || videoEl.ended) return;
      settleClock(true);
      sess.segmentStartMs = null;
      flushBatch(true, false);
    };

    const onEnded = () => {
      if (sess.stopped || sess.completed) return;
      settleClock(true);
      sess.segmentStartMs = null;
      sess.completed = true;
      if (sess.unflushedSec >= 0.5 && sess.unflushedSec < 1) sess.unflushedSec = 1;
      flushBatch(true, false);
    };

    const onVisibilityChange = () => {
      if (sess.stopped) return;
      if (isHidden()) {
        settleClock(false);
        sess.segmentStartMs = null;
        flushBatch(true, true);
      } else if (sess.started && !sess.completed && !sess.buffering && !sess.seeking && !videoEl.paused && !videoEl.ended) {
        sess.segmentStartMs = nowFn();
      }
    };

    function stop(reason = "stop") {
      if (sess.stopped) return;
      settleClock(false);
      sess.segmentStartMs = null;
      sess.stopped = true;
      if (sess.started && !sess.completed) {
        if (sess.unflushedSec >= 0.5 && sess.unflushedSec < 1) sess.unflushedSec = 1;
        flushBatch(true, reason === "page_hide" || reason === "modal_close");
      }
      if (videoEl && typeof videoEl.removeEventListener === "function") {
        videoEl.removeEventListener("play", onPlay);
        videoEl.removeEventListener("playing", onPlay);
        videoEl.removeEventListener("canplay", onPlay);
        videoEl.removeEventListener("waiting", onWaiting);
        videoEl.removeEventListener("stalled", onWaiting);
        videoEl.removeEventListener("seeking", onSeeking);
        videoEl.removeEventListener("seeked", onSeeked);
        videoEl.removeEventListener("timeupdate", onTimeUpdate);
        videoEl.removeEventListener("pause", onPause);
        videoEl.removeEventListener("ended", onEnded);
      }
      if (typeof document !== "undefined" && document.removeEventListener) {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    }

    if (videoEl && typeof videoEl.addEventListener === "function") {
      videoEl.addEventListener("play", onPlay);
      videoEl.addEventListener("playing", onPlay);
      videoEl.addEventListener("canplay", onPlay);
      videoEl.addEventListener("waiting", onWaiting);
      videoEl.addEventListener("stalled", onWaiting);
      videoEl.addEventListener("seeking", onSeeking);
      videoEl.addEventListener("seeked", onSeeked);
      videoEl.addEventListener("timeupdate", onTimeUpdate);
      videoEl.addEventListener("pause", onPause);
      videoEl.addEventListener("ended", onEnded);
    }
    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    sess.stop = stop;
    sess.settleClock = settleClock;
    sess.flushBatch = flushBatch;
    return sess;
  }

  function stopActiveVideo(reason) {
    if (state.activeVideoSession) {
      state.activeVideoSession.stop(reason);
      state.activeVideoSession = null;
    }
  }

  function attachVideoWatch(videoEl, lesson, levelKey, videoObj) {
    stopActiveVideo("replace_video");
    if (!videoEl || !lesson || !videoObj) return null;
    const meta = {
      videoId: resolveVideoId(lesson, levelKey, videoObj),
      chapterId: resolveChapterId(lesson),
      cls: Number(lesson.cls),
      termKey: lesson.term !== undefined && lesson.term !== null ? String(lesson.term) : "direct",
      difficultyLevel: levelKey || "low",
      language: normalizeLang(videoObj.language)
    };
    state.activeVideoSession = createVideoSession(videoEl, meta);
    return state.activeVideoSession;
  }

  if (typeof window !== "undefined") {
    if (typeof window.addEventListener === "function") {
      window.addEventListener("pagehide", () => {
        stopActiveVideo("page_hide");
        flushQueue(true);
      });
      window.addEventListener("beforeunload", () => {
        stopActiveVideo("page_hide");
        flushQueue(true);
      });
    }
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) flushQueue(true);
      });
    }
    if (typeof setInterval === "function") {
      state.flushTimer = setInterval(() => {
        if (readPendingQueue().length > 0) flushQueue(false);
      }, resolveBatchIntervalMs());
    }
    // Non-blocking visit queue + flush of any leftover events from prior session
    setTimeout(() => {
      recordVisit();
      if (readPendingQueue().length > 0) flushQueue(false);
    }, 500);
  }

  window.MEDHA_TRACKER = {
    BATCH_INTERVAL_MS: resolveBatchIntervalMs(),
    recordVisit,
    trackClassOpen,
    trackTermOpen,
    trackChapterOpen,
    trackVideoClick,
    trackManualOpen,
    trackManualDownload,
    attachVideoWatch,
    stopActiveVideo,
    createVideoSession,
    flush: flushQueue,
    getPendingCount: () => readPendingQueue().length,
    getState: () => state
  };
})();