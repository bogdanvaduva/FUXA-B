## Getting started with bSCADA

The goal of this tutorial is to demonstrate the basic usage of the most popular bSCADA features. You will learn how to:
- Connect devices to bSCADA
- Push data from devices to bSCADA
- Build a real-time GUI SCADA/HMI/Dashboard
- Define thresholds and trigger alarms

## Prerequisites

You will need to have bSCADA server up and running. To install bSCADA using [**Installation Guide**](Installing-and-Running.md).
bSCADA UI will be available using the URL: http://localhost:1881.

Sign in to the editor with the default account `admin` / `123456`, then change the password in **Setup → Users**. See [Using the SCADA features](Using-bSCADA.md#first-sign-in), which also shows how to use gateways, several running projects, editing together and high availability.

Principally bSCADA web server performs two page: 
- Visualization for end-user http://localhost:1881/home
- Editor to project and design http://localhost:1881/editor

In the editor, the persistent Setup rail on the left gives quick access to Views, Connections, Scripts, Settings and other project areas.

![](images/demo1.gif)

## Step 1. Connect device and configure tags
To connect the device you need to get the device credentials first. bSCADA supports various devices: Modbus RTU/TCP, Siemens S7 Protocol, OPC-UA, BACnet IP, MQTT, Ethernet/IP (Allen Bradley), ODBC, ADS, MELSEC, Redis, SNMP, GPIO, WebCam and WebAPI. After you connected to a device, you can configure the subscriptions of the live values, Tags, Sensor, etc.
You may find configuration guide by here [**HowTo Devices and Tags**](HowTo-Devices-and-Tags.md)

## Step 2. Create Visualization
We will create a View and add the most popular widgets. See the instructions below.

![](images/demo2.gif)

   ### Step 2.1 Create Empty View
   [**HowTo create View**](HowTo-View.md)
   ### Step 2.2 Bind Controls to View
   [**HowTo bind Controls**](HowTo-bind-Controls.md)
   ### Step 2.3 Bind Shapes to View
   [**HowTo bind Shapes**](HowTo-bind-Shapes.md)
   ### Step 2.4 Bind Chart Control to View
   [**HowTo chart Control**](HowTo-Chart-Control.md)

## Step 3. Configure UI Layout
[**HowTo UI Layout**](HowTo-UI-Layout.md)

## Step 4. Configure Alarms
[**HowTo setup Alarms**](HowTo-setup-Alarms.md)

## Step 5. Activate and create customer user

## Tips and tricks