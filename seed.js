/* Copia de ejemplo.json para poder abrir index.html con doble clic (file://),
   donde el navegador bloquea fetch(). Se usa solo si fetch('ejemplo.json') falla. */
window.EXAMPLE_DATA = {
  "version": 1,
  "routine": {
    "days": [
      {
        "id": "e1",
        "name": "Día 1 · Pecho, hombros y tríceps",
        "exercises": [
          {
            "name": "Press de banca",
            "sets": 3,
            "reps": "8-12",
            "targetWeight": null,
            "notes": "Bajá controlado hasta rozar el pecho.",
            "muscles": {
              "primary": [
                "Pecho"
              ],
              "secondary": [
                "Tríceps",
                "Hombros"
              ]
            }
          },
          {
            "name": "Press de hombros con mancuernas",
            "sets": 3,
            "reps": "8-12",
            "targetWeight": null,
            "notes": "",
            "muscles": {
              "primary": [
                "Hombros"
              ],
              "secondary": [
                "Tríceps"
              ]
            }
          },
          {
            "name": "Aperturas en máquina",
            "sets": 3,
            "reps": "10-15",
            "targetWeight": null,
            "notes": "",
            "muscles": {
              "primary": [
                "Pecho"
              ],
              "secondary": []
            }
          },
          {
            "name": "Elevaciones laterales",
            "sets": 3,
            "reps": "12-15",
            "targetWeight": null,
            "notes": "Peso liviano, sin balancear el cuerpo.",
            "muscles": {
              "primary": [
                "Hombros"
              ],
              "secondary": []
            }
          },
          {
            "name": "Extensión de tríceps en polea",
            "sets": 3,
            "reps": "10-10",
            "targetWeight": null,
            "notes": "Drop set: 10 repeticiones y, sin descansar, otras 10 con menos peso.",
            "muscles": {
              "primary": [
                "Tríceps"
              ],
              "secondary": []
            }
          }
        ]
      },
      {
        "id": "e2",
        "name": "Día 2 · Piernas",
        "exercises": [
          {
            "name": "Sentadilla",
            "sets": 3,
            "reps": "8-12",
            "targetWeight": null,
            "notes": "Rodillas en la línea de los pies.",
            "muscles": {
              "primary": [
                "Cuádriceps",
                "Glúteos"
              ],
              "secondary": [
                "Isquiotibiales"
              ]
            }
          },
          {
            "name": "Prensa de piernas",
            "sets": 3,
            "reps": "10-12",
            "targetWeight": null,
            "notes": "",
            "muscles": {
              "primary": [
                "Cuádriceps"
              ],
              "secondary": [
                "Glúteos"
              ]
            }
          },
          {
            "name": "Curl femoral en máquina",
            "sets": 3,
            "reps": "10-12",
            "targetWeight": null,
            "notes": "",
            "muscles": {
              "primary": [
                "Isquiotibiales"
              ],
              "secondary": []
            }
          },
          {
            "name": "Elevación de talones",
            "sets": 3,
            "reps": "12-15",
            "targetWeight": null,
            "notes": "",
            "muscles": {
              "primary": [
                "Pantorrillas"
              ],
              "secondary": []
            }
          },
          {
            "name": "Plancha",
            "sets": 3,
            "reps": "30 s",
            "targetWeight": null,
            "notes": "Superserie con el siguiente: hacé uno y enseguida el otro, después descansá.",
            "group": "ss1",
            "muscles": {
              "primary": [
                "Core"
              ],
              "secondary": []
            }
          },
          {
            "name": "Elevación de piernas acostado",
            "sets": 3,
            "reps": "12",
            "targetWeight": null,
            "notes": "",
            "group": "ss1",
            "muscles": {
              "primary": [
                "Core"
              ],
              "secondary": []
            }
          }
        ]
      },
      {
        "id": "e3",
        "name": "Día 3 · Espalda y bíceps",
        "exercises": [
          {
            "name": "Jalón al pecho",
            "sets": 3,
            "reps": "8-12",
            "targetWeight": null,
            "notes": "",
            "muscles": {
              "primary": [
                "Dorsales"
              ],
              "secondary": [
                "Bíceps"
              ]
            }
          },
          {
            "name": "Remo con mancuerna",
            "sets": 3,
            "reps": "8-12",
            "targetWeight": null,
            "notes": "Una mano apoyada en el banco, espalda recta.",
            "muscles": {
              "primary": [
                "Espalda media"
              ],
              "secondary": [
                "Bíceps"
              ]
            }
          },
          {
            "name": "Remo sentado en polea",
            "sets": 3,
            "reps": "10-12",
            "targetWeight": null,
            "notes": "",
            "muscles": {
              "primary": [
                "Espalda media"
              ],
              "secondary": []
            }
          },
          {
            "name": "Curl de bíceps con mancuernas",
            "sets": 3,
            "reps": "10-12",
            "targetWeight": null,
            "notes": "",
            "muscles": {
              "primary": [
                "Bíceps"
              ],
              "secondary": [
                "Antebrazos"
              ]
            }
          },
          {
            "name": "Curl martillo",
            "sets": 3,
            "reps": "10-12",
            "targetWeight": null,
            "notes": "",
            "muscles": {
              "primary": [
                "Bíceps",
                "Antebrazos"
              ],
              "secondary": []
            }
          }
        ]
      }
    ]
  },
  "weightUnit": "kg",
  "sessions": []
};
