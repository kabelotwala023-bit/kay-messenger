@echo off
echo Deploying Kay-Messenger...
git add .
git commit -m "Update Kay-Messenger"
git push origin main
echo.
echo Done! Changes will be live at https://kay-messenger.onrender.com in ~1 minute.
pause
