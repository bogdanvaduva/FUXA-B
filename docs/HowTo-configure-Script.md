To configure scripts open **Automate > Scripts** from the editor Setup rail (left sidebar).

![](images/setup-scripts.png)

Add a new script (a script is a javascript function), configure the function name and parameters, there are 2 type of parameters:
 - Tag ID
 - Value, number or string

Then you write your logic into the function. There are system call that you can use:
 - $setTag, to set value of Tag
 - $getTag, to get current Tag value

![](images/fuxa-script.gif)

You can test the script, to verify it makes sense to use the console.log method.

![](images/fuxa-script1.gif)

From the GUI you can configure in **Events** the call of script.

A script in **Client** mode runs in the browser as its own function: it sees its parameters, the system
functions, `console` and the browser globals (`window`, `globalThis`), not the internal variables of bSCADA.
Keep values shared between scripts or runs on `globalThis`, as in the interval example below.

![](images/fuxa-script2.gif)

If you use intervals in a script it's important you handle them correctly. For example if you have setInterval in a script and run the test multiple times this will create a new interval each time calling the same piece of code and you will have to restart bSCADA to clear it. One method to handle this is assign an ID to the interval and do a simple check if it exist. 

```
if (typeof globalThis.myTimer === 'undefined') globalThis.myTimer = null;

if (!globalThis.myTimer) globalThis.myTimer = setInterval(myTimerFunction, 1000);

async function myTimerFunction() {
  //myTimer code here every 1 sec
}
```