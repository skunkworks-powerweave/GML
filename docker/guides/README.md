# The user guides on the server

Copy the PDF files of the guides into this folder. People then find them in the platform: the question mark, then **Download my user guide**. No restart is needed. An empty folder is fine: the list is then not shown.

| File | Who is offered it |
|---|---|
| `GML_Who_Does_What.pdf` | Everybody |
| `GML_Guide_ASCEND_Participant.pdf` | ASCEND participants, also a teacher who takes part |
| `GML_Guide_ASCEND_Trainer.pdf` | Trainers who review a cohort |
| `GML_Guide_Programme_Admin.pdf`, `GML_Guide_Super_Admin.pdf` | That role |
| `GML_Guide_Teacher.pdf`, `GML_Guide_Mentor.pdf`, `GML_Guide_Observer.pdf` | That role |

Copy only these files. `GML_Quick_Start_Guide.pdf`, `GML_Complete_User_Guide.pdf` and `GML_UAT_Testing_Guide.pdf` describe a test site with practice people. The platform would offer them to everybody.

Give the files the rights to be read by everybody on the server (`chmod 644 *.pdf`); a file that the container cannot read is listed but does not open.

The PDF files are never committed: their pictures show pages of the ASCEND workbook, and this repository is public (`.gitignore`).
